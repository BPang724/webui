"use strict";

const directoryChildrenCache = new Map();
const directoryObjectsCache = new Map();
const directoryByPage = new Map();
const directoryPageLoads = new Map();
let directoryBindingsLoaded = false;
let directoryBindingsError = null;

async function requestDirectoryData(path) {
  const response = await fetch(
    new URL(`api/${path}`, window.location.href),
    { credentials: "same-origin", cache: "no-store" }
  );
  if (!response.ok) {
    throw new Error(`目錄 API 請求失敗（HTTP ${response.status}）。`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error("目錄 API 回傳格式錯誤。");
  }
  return data;
}

function parseDirectoryRows(rows, expectedParentId) {
  return rows.map((row) => {
    if (
      !row ||
      !Number.isInteger(row.cid) ||
      !Number.isInteger(row.pcid) ||
      row.pcid !== expectedParentId ||
      typeof row.child_name !== "string" ||
      typeof row.requires_experiment_access !== "boolean"
    ) {
      throw new Error("目錄 API 回傳的 class 資料格式錯誤。");
    }

    return {
      cid: row.cid,
      pcid: row.pcid,
      name: row.child_name,
      requiresExperimentAccess: row.requires_experiment_access
    };
  });
}

async function loadRootDirectories() {
  const rows = await requestDirectoryData("root");
  const directories = parseDirectoryRows(rows, 0);
  directoryChildrenCache.set(0, directories);
  return directories;
}

async function loadChildDirectories(parentId) {
  if (directoryChildrenCache.has(parentId)) {
    return directoryChildrenCache.get(parentId);
  }

  const rows = await requestDirectoryData(
    `subclass/pcid/${encodeURIComponent(parentId)}`
  );
  const directories = parseDirectoryRows(rows, parentId);
  directoryChildrenCache.set(parentId, directories);
  return directories;
}

function invalidateChildDirectories(parentId) {
  directoryChildrenCache.delete(parentId);
}

function invalidateDirectoryObjects(cid) {
  directoryObjectsCache.delete(cid);
}

async function loadDirectoryObjects(cid) {
  if (directoryObjectsCache.has(cid)) {
    return directoryObjectsCache.get(cid);
  }

  const rows = await requestDirectoryData(
    `root/co/${encodeURIComponent(cid)}`
  );
  if (
    rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))
  ) {
    throw new Error("CO API 回傳的 object 資料格式錯誤。");
  }

  directoryObjectsCache.set(cid, rows);
  return rows;
}

async function initializeDirectoryNavigation() {
  directoryBindingsLoaded = false;
  directoryBindingsError = null;
  directoryByPage.clear();
  directoryChildrenCache.clear();
  directoryObjectsCache.clear();
  directoryPageLoads.clear();

  const buttons = $$("[data-directory-name][data-page]");
  const rootButtons = buttons.filter(
    (button) => !button.dataset.parentDirectoryName
  );
  const workflowButtons = buttons.filter(
    (button) => button.dataset.parentDirectoryName === "實驗編輯"
  );
  buttons.forEach((button) => button.removeAttribute("data-cid"));

  try {
    const directories = await loadRootDirectories();
    const directoriesByName = new Map(
      directories.map((directory) => [directory.name, directory])
    );

    rootButtons.forEach((button) => {
      const directory = directoriesByName.get(button.dataset.directoryName);
      if (!directory) return;

      button.dataset.cid = String(directory.cid);
      directoryByPage.set(button.dataset.page, directory);
    });

    const workflowDirectory = directoriesByName.get("實驗編輯");
    if (!workflowDirectory && canAccessExperiments) {
      throw new Error("資料庫中找不到「實驗編輯」目錄。");
    }

    if (workflowDirectory) {
      const workflowChildren = await loadChildDirectories(workflowDirectory.cid);
      if (workflowChildren.length === 0) {
        workflowButtons.forEach((button) => {
          button.dataset.cid = String(workflowDirectory.cid);
          directoryByPage.set(button.dataset.page, workflowDirectory);
        });
      } else {
        const childrenByName = new Map(
          workflowChildren.map((directory) => [directory.name, directory])
        );
        workflowButtons.forEach((button) => {
          const directory = childrenByName.get(button.dataset.directoryName);
          if (!directory) {
            throw new Error(
              `資料庫中找不到「${button.dataset.directoryName}」子目錄。`
            );
          }

          button.dataset.cid = String(directory.cid);
          directoryByPage.set(button.dataset.page, directory);
        });
      }
    }

    directoryBindingsLoaded = true;
    return true;
  } catch (error) {
    directoryBindingsError = error;
    console.error("載入 root 目錄失敗", error);
    showToast(
      error instanceof Error ? error.message : "無法載入目錄，請稍後重試。"
    );
    return false;
  }
}

function loadDirectoryForPage(pageName) {
  if (!directoryBindingsLoaded) return Promise.resolve();

  if (directoryPageLoads.has(pageName)) {
    return directoryPageLoads.get(pageName);
  }

  const directory = directoryByPage.get(pageName);
  if (!directory) {
    return Promise.reject(
      new Error(`資料庫中找不到「${pageNames[pageName]}」目錄。`)
    );
  }

  const loadPromise = (async () => {
    if (pageName === "dataset") return;
    const children = await loadChildDirectories(directory.cid);
    if (children.length) {
      throw new Error(
        `「${directory.name}」在資料庫中有子目錄，尚未對應到靜態頁面。`
      );
    }

    await loadDirectoryObjects(directory.cid);
  })();

  const trackedLoad = loadPromise.finally(() => {
    directoryPageLoads.delete(pageName);
  });
  directoryPageLoads.set(pageName, trackedLoad);
  return trackedLoad;
}
