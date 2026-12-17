"use strict";

/* ---------- Sidebar 收合 ---------- */

const sidebarToggle = $("#sidebarToggle");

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

/* ---------- 頁面導覽 ---------- */

const pageNames = {
  overview: "實驗總覽",
  workflow: "實驗編輯",
  dataset: "Playlist 標註",
  compare: "實驗比較",
  history: "執行紀錄",
  video: "影片觀看"
};

const experimentPages = new Set([
  "overview",
  "workflow",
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
  $$(".page-view").forEach((page) => {
    page.classList.toggle("hidden", page.id !== `page-${pageName}`);
  });

  $$(".sidebar-link").forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.page === pageName
    );
  });

  $("#pageTitle").textContent = pageNames[pageName];
  $("#breadcrumbCurrent").textContent = pageNames[pageName];

  if (["overview", "workflow", "dataset", "compare"].includes(pageName)) {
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
