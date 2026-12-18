"use strict";

/* ---------- Sidebar 收合 ---------- */

const sidebarToggle = $("#sidebarToggle");
const workflowSubmenu = $("#workflowSubmenu");
const workflowSubmenuToggle = $("#workflowSubmenuToggle");

function setWorkflowSubmenuExpanded(expanded) {
  if (!workflowSubmenu || !workflowSubmenuToggle) return;

  workflowSubmenu.classList.toggle("hidden", !expanded);
  workflowSubmenuToggle.setAttribute("aria-expanded", String(expanded));
  workflowSubmenuToggle.setAttribute(
    "aria-label",
    expanded ? "收合實驗編輯子目錄" : "展開實驗編輯子目錄"
  );
  workflowSubmenuToggle.textContent = expanded ? "⌃" : "⌄";
}

if (workflowSubmenuToggle) {
  workflowSubmenuToggle.addEventListener("click", () => {
    const expanded = workflowSubmenuToggle.getAttribute("aria-expanded") === "true";
    setWorkflowSubmenuExpanded(!expanded);
  });
}

function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);

  if (sidebarToggle) {
    sidebarToggle.textContent = collapsed ? "›" : "‹";
    sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
    sidebarToggle.setAttribute(
      "aria-label",
      collapsed ? "展開側邊欄" : "收合側邊欄"
    );
    sidebarToggle.title = collapsed ? "展開側邊欄" : "收合側邊欄";
  }
}

if (sidebarToggle) {
  sidebarToggle.addEventListener("click", () => {
    const isCollapsed =
      document.body.classList.contains("sidebar-collapsed");

    setSidebarCollapsed(!isCollapsed);
  });
}

document.addEventListener("keydown", (event) => {
  if (
    event.key !== "Escape" ||
    document.body.classList.contains("sidebar-collapsed")
  ) {
    return;
  }

  setSidebarCollapsed(true);
});

/* ---------- 頁面導覽 ---------- */

const pageNames = {
  overview: "實驗總覽",
  workflow: "流程設定",
  outline: "大綱生成",
  dataset: "Playlist 標註",
  compare: "實驗比較",
  history: "執行紀錄",
  video: "影片觀看"
};

const experimentPages = new Set([
  "overview",
  "workflow",
  "outline",
  "dataset",
  "compare",
  "history"
]);

$("#brandHome").addEventListener("click", () => {
  navigateToPage("video");
});

function navigateToPage(pageName) {
  if (!pageNames[pageName] ||
      (experimentPages.has(pageName) && !canAccessExperiments)) {
    return;
  }

  if (pageName === "workflow" || pageName === "outline") {
    setWorkflowSubmenuExpanded(true);
  }

  showPage(pageName);

  if (directoryBindingsError) {
    initializeDirectoryNavigation().then((loaded) => {
      if (loaded) loadDirectoryForPageAndReport(pageName);
    });
    return;
  }

  if (directoryBindingsLoaded) {
    loadDirectoryForPageAndReport(pageName);
  }
}

function loadDirectoryForPageAndReport(pageName) {
  if (pageName === "dataset") {
    initializePlaylistManagement();
    return;
  }

  loadDirectoryForPage(pageName).catch((error) => {
    console.error("載入資料庫目錄失敗", error);
    showToast(
      error instanceof Error ? error.message : "無法載入目錄資料。"
    );
  });
}

function showPage(pageName) {
  const isWorkflowPage = pageName === "workflow" || pageName === "outline";
  const sharedToolbar = $("#workflowSharedToolbar");
  const toolbarHost = $(`#page-${pageName} .workflow-toolbar-host`);
  if (sharedToolbar) {
    if (toolbarHost) {
      toolbarHost.append(sharedToolbar);
      sharedToolbar.classList.remove("hidden");
    } else {
      sharedToolbar.classList.add("hidden");
    }
  }

  $$(".page-view").forEach((page) => {
    page.classList.toggle("hidden", page.id !== `page-${pageName}`);
  });

  $$(".sidebar-link").forEach((button) => {
    const isEditorParent =
      button.dataset.directoryName === "實驗編輯" &&
      !button.dataset.parentDirectoryName;
    const isEditorChild =
      button.dataset.parentDirectoryName === "實驗編輯";
    button.classList.toggle(
      "active",
      (isWorkflowPage && isEditorParent) ||
      (isEditorChild && button.dataset.page === pageName) ||
      (!isEditorParent && !isEditorChild && button.dataset.page === pageName)
    );
  });
  $("#workflowNavGroup")?.classList.toggle("active", isWorkflowPage);

  $("#pageTitle").textContent = pageNames[pageName];
  $("#breadcrumbCurrent").textContent = pageNames[pageName];

  if (
    ["overview", "workflow", "outline", "dataset", "compare"].includes(pageName)
  ) {
    loadDatasetsForPage().catch((error) => {
      console.error("初始化 Playlist 頁面失敗", error);
      showToast("無法顯示 Playlist 頁面，請重新整理。");
    });
  }

  if (pageName === "compare") {
    renderComparison();
  }

  if (pageName === "history") {
    renderHistory();
  }

  if (pageName === "overview") {
    renderOverview();
  }

  if (pageName === "workflow") {
    renderWorkflowExperiments();
  }

  if (window.innerWidth <= 620) {
    setSidebarCollapsed(true);
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$("[data-page]").forEach((button) => {
  button.addEventListener("click", () => {
    navigateToPage(button.dataset.page);
  });
});

$$("[data-go-page]").forEach((button) => {
  button.addEventListener("click", () => {
    navigateToPage(button.dataset.goPage);
  });
});
