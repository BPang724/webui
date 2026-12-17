"use strict";

/* ---------- Dataset 與 Ground Truth ---------- */

const videoData = Object.create(null);
const datasetRecords = new Map();

let selectedVideoId = null;
let annotationDirty = false;
let datasetListLoaded = false;
let datasetListPromise = null;
let youtubeApiPromise = null;
let youtubePlayer = null;
let youtubePlayerVideoId = null;
let youtubePlayerReady = false;
let youtubePlayerGeneration = 0;
let renderedPreviewVideoId = null;
let playlistRecords = [];
let playlistCreateInProgress = false;
let playlistDeleteInProgress = false;

function disableDatasetApiControls() {
  [
    "#datasetSelect",
    "#compareDatasetSelect",
    "#newVideoUrl",
    "#addVideoButton",
    "#videoList",
    "#removeVideoButton",
    "#recordTimestampButton"
  ].forEach((selector) => {
    $(selector).disabled = true;
  });
}

function showDatasetApiDisabledMessage() {
  showToast("影片與時間標註功能暫停中。");
}

disableDatasetApiControls();

async function loadDatasetList() {
  for (const name of Object.keys(videoData)) delete videoData[name];
  datasetRecords.clear();
  selectedVideoId = null;
  annotationDirty = false;

  renderDatasetOptions();
  renderVideoList();
  renderSelectedVideo();
  renderComparison();
  datasetListLoaded = true;
}

async function ensureDatasetListLoaded() {
  if (datasetListLoaded) return;
  if (!datasetListPromise) {
    datasetListPromise = loadDatasetList().finally(() => {
      datasetListPromise = null;
    });
  }
  await datasetListPromise;
}

async function loadDatasetsForPage() {
  await ensureDatasetListLoaded();
}

function renderPlaylistOptions(selectedCid) {
  const selector = $("#annotationDatasetSelect");
  if (!playlistRecords.length) {
    selector.replaceChildren(new Option("尚無 Playlist", ""));
    selector.disabled = true;
    $("#deleteDatasetSelect").replaceChildren(new Option("尚無 Playlist", ""));
    $("#deleteDatasetSelect").disabled = true;
    $("#deleteDatasetButton").disabled = true;
    $("#confirmDeleteDatasetButton").disabled = true;
    return;
  }

  const createOptions = () => playlistRecords.map(
    (playlist) => new Option(playlist.name, String(playlist.cid))
  );
  selector.replaceChildren(...createOptions());
  const deleteSelector = $("#deleteDatasetSelect");
  deleteSelector.replaceChildren(...createOptions());
  const selectionExists = playlistRecords.some(
    (playlist) => playlist.cid === selectedCid
  );
  const selectedValue = String(
    selectionExists ? selectedCid : playlistRecords[0].cid
  );
  selector.value = selectedValue;
  deleteSelector.value = selectedValue;
  selector.disabled = false;
  deleteSelector.disabled = false;
  $("#deleteDatasetButton").disabled = false;
  $("#confirmDeleteDatasetButton").disabled = false;
}

async function initializePlaylistManagement() {
  if (!canAccessExperiments) return;

  const createButton = $("#createDatasetButton");
  const nameInput = $("#newDatasetName");
  try {
    const annotationDirectory = directoryByPage.get("dataset");
    if (!annotationDirectory) {
      throw new Error("資料庫中找不到「影片標註」目錄。");
    }

    playlistRecords = await loadChildDirectories(annotationDirectory.cid);
    renderPlaylistOptions();
    $("#playlistStatus").textContent = playlistRecords.length
      ? `目前有 ${playlistRecords.length} 個 Playlist，新增後會掛在「影片標註」底下。`
      : "目前沒有 Playlist；新增後會掛在「影片標註」底下。";
    createButton.disabled = false;
    nameInput.disabled = false;
    updateCreatePlaylistButton();
  } catch (error) {
    console.error("載入 Playlist 失敗", error);
    showToast(
      error instanceof Error ? error.message : "無法載入 Playlist。"
    );
  }
}

function getCurrentVideoList() {
  return videoData[$("#annotationDatasetSelect").value] || [];
}

function getSelectedVideo() {
  return getCurrentVideoList().find(
    (video) => video.id === selectedVideoId
  ) || getCurrentVideoList()[0] || null;
}

function markAnnotationDirty() {
  annotationDirty = true;
  $("#annotationStatus").textContent = "尚未儲存";
  $("#annotationStatus").className = "badge badge-warning";
}

function renderAnnotationStatus() {
  $("#annotationStatus").textContent = annotationDirty
    ? "尚未儲存"
    : "已儲存";
  $("#annotationStatus").className = annotationDirty
    ? "badge badge-warning"
    : "badge badge-success";
}

async function saveVideoTimestamps() {
  showDatasetApiDisabledMessage();
  return false;
}

function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise((resolve, reject) => {
    const previousCallback = window.onYouTubeIframeAPIReady;
    const script = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    ) || document.createElement("script");
    const timeoutId = window.setTimeout(() => {
      reject(new Error("等待 YouTube 播放器 API 逾時。"));
    }, 15000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeoutId);
      resolve(window.YT);
      if (typeof previousCallback === "function") previousCallback();
    };

    script.addEventListener("error", () => {
      window.clearTimeout(timeoutId);
      reject(new Error("無法載入 YouTube 播放器 API。"));
    }, { once: true });

    if (!script.src) {
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      document.head.append(script);
    }
  });

  return youtubeApiPromise;
}

function destroyYouTubePlayer() {
  youtubePlayerGeneration += 1;
  youtubePlayerVideoId = null;
  youtubePlayerReady = false;
  $("#recordTimestampButton").disabled = true;
  if (youtubePlayer) {
    youtubePlayer.destroy();
    youtubePlayer = null;
  }
}

async function initializeYouTubePlayer(video) {
  destroyYouTubePlayer();
  const generation = youtubePlayerGeneration;
  youtubePlayerVideoId = video.id;

  try {
    const youtube = await loadYouTubeIframeApi();
    if (
      generation !== youtubePlayerGeneration ||
      !document.getElementById("youtubePlayer")
    ) {
      return;
    }

    youtubePlayer = new youtube.Player("youtubePlayer", {
      events: {
        onReady: () => {
          if (
            generation === youtubePlayerGeneration &&
            selectedVideoId === video.id
          ) {
            youtubePlayerReady = true;
            $("#recordTimestampButton").disabled = false;
          }
        },
        onError: (event) => {
          if (generation !== youtubePlayerGeneration) return;
          youtubePlayerReady = false;
          $("#recordTimestampButton").disabled = true;
          console.error("YouTube 播放器錯誤", event.data);
          showToast("YouTube 影片無法播放，請確認影片允許嵌入。");
        }
      }
    });
  } catch (error) {
    if (generation !== youtubePlayerGeneration) return;
    console.error("初始化 YouTube 播放器失敗", error);
    showToast("無法載入 YouTube 播放器，請稍後重試或重新整理頁面。");
  }
}

function renderVideoList() {
  const videos = getCurrentVideoList();
  const videoSelect = $("#videoList");
  const removeVideoButton = $("#removeVideoButton");

  $("#videoCount").textContent = `共 ${videos.length} 部影片`;
  if (!videos.some((video) => video.id === selectedVideoId)) {
    selectedVideoId = videos[0]?.id || null;
  }

  videoSelect.disabled = videos.length === 0;
  videoSelect.innerHTML = videos.length
    ? videos.map((video) => `
      <option value="${escapeHTML(video.id)}">
        ${escapeHTML(video.title)} · ${escapeHTML(video.duration)} · ${video.timestamps.length} 個時間點
      </option>
    `).join("")
    : `<option value="">Playlist API 暫停中</option>`;
  videoSelect.value = selectedVideoId === null ? "" : String(selectedVideoId);
  removeVideoButton.hidden = !selectedVideoId;
}

function removeSelectedVideo() {
  showDatasetApiDisabledMessage();
}

function renderSelectedVideo() {
  const video = getSelectedVideo();
  const preview = $("#page-dataset .video-preview");

  if (!video) {
    destroyYouTubePlayer();
    renderedPreviewVideoId = null;
    const hasDataset = Boolean($("#annotationDatasetSelect").value);
    $("#selectedVideoTitle").textContent = "尚未選取影片";
    $("#selectedVideoMeta").textContent = hasDataset
      ? "Playlist API 暫停中，無法載入影片。"
      : "Playlist API 暫停中，相關功能暫不可用。";
    $("#annotationStatus").textContent = "功能暫停";
    $("#annotationStatus").className = "badge badge-warning";
    preview.className = "video-preview";
    preview.innerHTML = `
      <div class="preview-icon">▶</div>
      <h4>Playlist API 暫停中</h4>
      <p>頁面保留，但 Playlist、影片與 Ground Truth 操作目前停用。</p>
    `;
    $("#timestampList").innerHTML =
      `<div class="timestamp-empty">時間標註功能暫停中。</div>`;
    $("#timestampSummary").textContent = "共 0 個 Ground Truth 時間點";
    return;
  }

  $("#selectedVideoTitle").textContent = video.title;
  $("#selectedVideoMeta").textContent =
    `${$("#annotationDatasetSelect").value} · 影片長度 ${video.duration}`;
  if (video.youtubeId && renderedPreviewVideoId !== video.id) {
    destroyYouTubePlayer();
    renderedPreviewVideoId = video.id;
    preview.className = "video-preview video-preview-playing";
    preview.innerHTML = `
      <div class="youtube-embed">
        <iframe
          id="youtubePlayer"
          src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.youtubeId)}?enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}&playsinline=1"
          title="${escapeHTML(video.title)}"
          loading="lazy"
          referrerpolicy="strict-origin-when-cross-origin"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowfullscreen
        ></iframe>
      </div>
    `;
    initializeYouTubePlayer(video);
  } else if (!video.youtubeId && renderedPreviewVideoId !== video.id) {
    destroyYouTubePlayer();
    renderedPreviewVideoId = video.id;
    preview.className = "video-preview";
    preview.innerHTML = `
      <div class="preview-icon">▶</div>
      <h4>影片預覽區</h4>
      <p>
        此處預留影片播放器。後續可接入影片 URL 或實體影片路徑。
      </p>
    `;
  }

  renderAnnotationStatus();

  renderTimestampRows(video);
}

function renderTimestampRows(video) {
  const timestamps = video.timestamps;

  if (!timestamps.length) {
    $("#timestampList").innerHTML = `
      <div class="timestamp-empty">
        目前沒有時間點，播放至切換位置後點選「記錄目前播放時間」。
      </div>
    `;
  } else {
    $("#timestampList").innerHTML = timestamps.map((timestamp, index) => {
      const [hours = "", minutes = "", seconds = ""] = timestamp.split(":");
      return `
        <div class="timestamp-row" data-timestamp-index="${index}">
          <span class="timestamp-number">
            時間點 ${String(index + 1).padStart(2, "0")}
          </span>
          <div class="timestamp-input-group" role="group"
            aria-label="時間點 ${index + 1}，時分秒">
            <input
              class="input timestamp-part"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              aria-label="小時"
              placeholder="HH"
              maxlength="2"
              value="${escapeHTML(hours)}"
              data-index="${index}"
              data-part="0"
              disabled
            >
            <span class="timestamp-separator" aria-hidden="true">:</span>
            <input
              class="input timestamp-part"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              aria-label="分鐘"
              placeholder="MM"
              maxlength="2"
              value="${escapeHTML(minutes)}"
              data-index="${index}"
              data-part="1"
              disabled
            >
            <span class="timestamp-separator" aria-hidden="true">:</span>
            <input
              class="input timestamp-part"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              aria-label="秒"
              placeholder="SS"
              maxlength="2"
              value="${escapeHTML(seconds)}"
              data-index="${index}"
              data-part="2"
              disabled
            >
          </div>
          <button
            class="btn btn-small btn-danger remove-timestamp"
            type="button"
            data-index="${index}"
            disabled
          >刪除</button>
        </div>
      `;
    }).join("");
  }

  $("#timestampSummary").textContent =
    `共 ${timestamps.length} 個 Ground Truth 時間點`;

  $$(".timestamp-part").forEach((input) => {
    input.addEventListener("input", () => {
      const index = Number(input.dataset.index);
      const part = Number(input.dataset.part);
      input.value = input.value.replace(/\D/g, "").slice(0, 2);
      const row = input.closest(".timestamp-row");
      const parts = $$(".timestamp-part", row);
      video.timestamps[index] = parts.map((field) => field.value).join(":");
      markAnnotationDirty();

      if (input.value.length === 2 && part < parts.length - 1) {
        parts[part + 1].focus();
      }
    });

    input.addEventListener("keydown", (event) => {
      const part = Number(input.dataset.part);
      if (event.key === "Backspace" && !input.value && part > 0) {
        const previous = input.closest(".timestamp-row")
          .querySelectorAll(".timestamp-part")[part - 1];
        previous.focus();
      }
    });

    input.addEventListener("change", () => {
      const value = video.timestamps[Number(input.dataset.index)];
      if (!value || value.split(":").some((part) => part.length !== 2)) return;
      if (!isValidTimestamp(value)) {
        showToast("分鐘和秒鐘需介於 00 至 59。");
        input.focus();
        return;
      }
      if (video.timestamps.some((timestamp, timestampIndex) =>
        timestampIndex !== Number(input.dataset.index) &&
        isValidTimestamp(timestamp) &&
        timestampToSeconds(timestamp) === timestampToSeconds(value)
      )) {
        showToast("同一支影片不能有重複的切換時間點。");
        restorePersistedTimestamps(video);
        return;
      }
      sortTimestamps(video.timestamps);
      saveVideoTimestamps();
    });
  });

  $("#timestampList").querySelectorAll(".timestamp-row").forEach((row) => {
    row.title = "點擊跳轉至影片中的此時間點";
    row.addEventListener("click", (event) => {
      if (event.target.closest(".remove-timestamp")) return;

      const currentVideo = getSelectedVideo();
      const timestamp = currentVideo?.timestamps[
        Number(row.dataset.timestampIndex)
      ];
      if (!currentVideo || currentVideo.id !== video.id || !timestamp) return;
      if (!isValidTimestamp(timestamp)) {
        showToast("請先完成此時間點的 HH、MM、SS 輸入。");
        return;
      }
      if (
        !youtubePlayerReady ||
        !youtubePlayer ||
        youtubePlayerVideoId !== video.id
      ) {
        showToast("YouTube 播放器尚未就緒，請稍後再試。");
        return;
      }

      youtubePlayer.seekTo(timestampToSeconds(timestamp), true);
    });
  });

  $$(".remove-timestamp").forEach((button) => {
    button.addEventListener("click", async () => {
      const index = Number(button.dataset.index);
      video.timestamps.splice(index, 1);
      markAnnotationDirty();
      renderTimestampRows(video);
      renderVideoList();
      await saveVideoTimestamps();
    });
  });
}

function isValidTimestamp(value) {
  return /^\d{2}:[0-5]\d:[0-5]\d$/.test(value);
}

function timestampToSeconds(timestamp) {
  const [hours, minutes, seconds] = timestamp.split(":").map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

function sortTimestamps(timestamps) {
  timestamps.sort((a, b) => timestampToSeconds(a) - timestampToSeconds(b));
}

function renderDatasetOptions(selectedDataset) {
  const datasetNames = Array.from(datasetRecords.keys());
  const datasetOptions = datasetNames.map((datasetName) => `
    <option value="${escapeHTML(datasetName)}"
      ${datasetName === selectedDataset ? "selected" : ""}>
      ${escapeHTML(datasetName)}
    </option>
  `).join("");
  const fallbackDataset = datasetNames[0] || "";
  const currentWorkflowDataset =
    selectedDataset ?? ($("#datasetSelect").value || fallbackDataset);
  const currentCompareDataset = $("#compareDatasetSelect").value || "all";

  $("#datasetSelect").innerHTML = datasetOptions ||
    `<option value="">Playlist API 暫停中</option>`;
  $("#compareDatasetSelect").innerHTML = `
    <option value="all">Playlist API 暫停中</option>
    ${datasetOptions}
  `;

  $("#datasetSelect").value = datasetNames.includes(currentWorkflowDataset)
    ? currentWorkflowDataset
    : "";
  $("#compareDatasetSelect").value =
    currentCompareDataset === "all" ||
    datasetNames.includes(currentCompareDataset)
      ? currentCompareDataset
      : "all";
  disableDatasetApiControls();
  updateOverviewDataset();
}

function updateCreatePlaylistButton() {
  const nameInput = $("#newDatasetName");
  $("#confirmCreateDatasetButton").disabled =
    nameInput.disabled || !nameInput.value.trim() || playlistCreateInProgress;
}

$("#newDatasetName").addEventListener("input", updateCreatePlaylistButton);

$("#createDatasetButton").addEventListener("click", () => {
  const nameInput = $("#newDatasetName");
  nameInput.value = "";
  updateCreatePlaylistButton();
  $("#createDatasetDialog").showModal();
  nameInput.focus();
});

$("#cancelCreateDatasetButton").addEventListener("click", () => {
  $("#createDatasetDialog").close();
});

async function createPlaylist() {
  if (playlistCreateInProgress) return;

  const nameInput = $("#newDatasetName");
  const playlistName = nameInput.value.trim();
  const annotationDirectory = directoryByPage.get("dataset");
  if (!annotationDirectory) {
    showToast("資料庫中找不到「影片標註」目錄。");
    return;
  }
  if (!playlistName) {
    showToast("請輸入 Playlist 名稱。");
    nameInput.focus();
    return;
  }

  playlistCreateInProgress = true;
  updateCreatePlaylistButton();
  try {
    const response = await fetch(
      new URL(
        `api/subclass/pcid/${encodeURIComponent(annotationDirectory.cid)}`,
        window.location.href
      ),
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: playlistName })
      }
    );
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 409) {
        throw new Error("此 Playlist 名稱已存在，請使用其他名稱。");
      }
      if (response.status === 403) {
        throw new Error("目前帳號沒有新增 Playlist 的權限。");
      }
      throw new Error(
        typeof result.detail === "string"
          ? result.detail
          : `新增 Playlist 失敗（HTTP ${response.status}）。`
      );
    }
    if (
      !result ||
      !Number.isInteger(result.cid) ||
      result.pcid !== annotationDirectory.cid ||
      result.child_name !== playlistName ||
      result.requires_experiment_access !== true
    ) {
      throw new Error("Playlist API 回傳資料格式錯誤。");
    }

    invalidateChildDirectories(annotationDirectory.cid);
    playlistRecords = [
      ...playlistRecords.filter((playlist) => playlist.cid !== result.cid),
      {
        cid: result.cid,
        pcid: result.pcid,
        name: result.child_name,
        requiresExperimentAccess: result.requires_experiment_access
      }
    ];
    renderPlaylistOptions(result.cid);
    $("#playlistStatus").textContent =
      `目前有 ${playlistRecords.length} 個 Playlist，新增後會掛在「影片標註」底下。`;
    $("#createDatasetDialog").close();
    nameInput.value = "";
    showToast(`Playlist「${playlistName}」已新增。`);
  } catch (error) {
    console.error("新增 Playlist 失敗", error);
    showToast(
      error instanceof Error ? error.message : "新增 Playlist 失敗。"
    );
  } finally {
    playlistCreateInProgress = false;
    updateCreatePlaylistButton();
  }
}

async function deletePlaylist() {
  if (playlistDeleteInProgress) return;

  const annotationDirectory = directoryByPage.get("dataset");
  const playlistCid = Number($("#deleteDatasetSelect").value);
  const playlist = playlistRecords.find((item) => item.cid === playlistCid);
  if (!annotationDirectory || !playlist) {
    showToast("請先選擇要刪除的 Playlist。");
    return;
  }

  playlistDeleteInProgress = true;
  $("#confirmDeleteDatasetButton").disabled = true;
  try {
    const response = await fetch(
      new URL(
        `api/subclass/pcid/${encodeURIComponent(annotationDirectory.cid)}/${encodeURIComponent(playlist.cid)}`,
        window.location.href
      ),
      { method: "DELETE", credentials: "same-origin" }
    );
    if (!response.ok) {
      let detail = `刪除 Playlist 失敗（HTTP ${response.status}）。`;
      if (response.headers.get("content-type")?.includes("application/json")) {
        const result = await response.json();
        if (typeof result.detail === "string") detail = result.detail;
      }
      if (response.status === 409) {
        detail = "此 Playlist 尚有子目錄或關聯資料，暫時無法刪除。";
      }
      throw new Error(detail);
    }

    playlistRecords = playlistRecords.filter(
      (item) => item.cid !== playlist.cid
    );
    invalidateChildDirectories(annotationDirectory.cid);
    renderPlaylistOptions();
    $("#playlistStatus").textContent = playlistRecords.length
      ? `目前有 ${playlistRecords.length} 個 Playlist，新增後會掛在「影片標註」底下。`
      : "目前沒有 Playlist；新增後會掛在「影片標註」底下。";
    $("#deleteDatasetDialog").close();
    showToast(`Playlist「${playlist.name}」已刪除。`);
  } catch (error) {
    console.error("刪除 Playlist 失敗", error);
    showToast(
      error instanceof Error ? error.message : "刪除 Playlist 失敗。"
    );
  } finally {
    playlistDeleteInProgress = false;
    $("#confirmDeleteDatasetButton").disabled =
      !playlistRecords.some(
        (item) => item.cid === Number($("#deleteDatasetSelect").value)
      );
  }
}

$("#confirmCreateDatasetButton").addEventListener("click", createPlaylist);
$("#createDatasetForm").addEventListener("submit", (event) => {
  event.preventDefault();
  createPlaylist();
});

$("#deleteDatasetButton").addEventListener("click", () => {
  if (!playlistRecords.length) return;
  $("#deleteDatasetDialog").showModal();
});

$("#cancelDeleteDatasetButton").addEventListener("click", () => {
  $("#deleteDatasetDialog").close();
});

$("#confirmDeleteDatasetButton").addEventListener("click", deletePlaylist);

$("#addVideoButton").addEventListener(
  "click",
  showDatasetApiDisabledMessage
);

$("#annotationDatasetSelect").addEventListener("change", () => {
  selectedVideoId = null;
  annotationDirty = false;
  renderVideoList();
  renderSelectedVideo();
});

$("#videoList").addEventListener("change", () => {
  selectedVideoId = Number($("#videoList").value) || null;
  annotationDirty = false;
  renderVideoList();
  renderSelectedVideo();
});

$("#removeVideoButton").addEventListener("click", removeSelectedVideo);

$("#recordTimestampButton").addEventListener(
  "click",
  showDatasetApiDisabledMessage
);
