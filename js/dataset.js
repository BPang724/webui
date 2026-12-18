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
let videoCreateInProgress = false;
let timestampSaveInProgress = false;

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
    $("#newVideoUrl").disabled = true;
    $("#addVideoButton").disabled = true;
    $("#deleteDatasetSelect").replaceChildren(new Option("尚無 Playlist", ""));
    $("#deleteDatasetSelect").disabled = true;
    $("#deleteDatasetButton").disabled = true;
    $("#confirmDeleteDatasetButton").disabled = true;
    renderVideoList();
    renderSelectedVideo();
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
  $("#newVideoUrl").disabled = videoCreateInProgress;
  $("#addVideoButton").disabled = videoCreateInProgress;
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
    const selectedCid = Number($("#annotationDatasetSelect").value);
    if (selectedCid) {
      try {
        await loadPlaylistVideos(selectedCid);
      } catch (error) {
        console.error("載入 Playlist 影片失敗", error);
        showToast(
          error instanceof Error ? error.message : "無法載入 Playlist 影片。"
        );
      }
    }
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

function parsePlaylistVideo(row, expectedCid) {
  if (
    !row ||
    typeof row !== "object" ||
    row.cid !== expectedCid ||
    !Number.isInteger(row.oid) ||
    typeof row.title !== "string" ||
    typeof row.sourceurl !== "string"
  ) {
    throw new Error("CO API 回傳的影片資料格式錯誤。");
  }

  const youtubeId = extractYouTubeVideoId(row.sourceurl);
  if (!youtubeId) {
    throw new Error("Playlist 中有無效的 YouTube 影片網址。");
  }
  const groundTruth = parseGroundTruthSeconds(row.ground_truth ?? []);
  const timestamps = groundTruth.map(secondsToTimestamp);

  return {
    id: String(row.oid),
    youtubeId,
    title: row.title,
    timestamps,
    persistedTimestamps: [...timestamps]
  };
}

function parseGroundTruthSeconds(value) {
  if (
    !Array.isArray(value) ||
    value.some(
      (seconds) =>
        !Number.isInteger(seconds) || seconds < 0 || seconds > 359999
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new Error("影片的 Ground Truth 資料格式錯誤。");
  }
  return [...value].sort((first, second) => first - second);
}

function extractYouTubeVideoId(sourceUrl) {
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }

  const hostname = url.hostname.toLowerCase();
  if (hostname === "youtu.be" || hostname === "www.youtu.be") {
    return url.pathname.split("/").filter(Boolean)[0] || null;
  }
  if (
    ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]
      .includes(hostname)
  ) {
    if (url.pathname === "/watch") return url.searchParams.get("v");
    const [kind, videoId] = url.pathname.split("/").filter(Boolean);
    if (["embed", "shorts", "live", "v"].includes(kind)) {
      return videoId || null;
    }
  }
  if (
    ["youtube-nocookie.com", "www.youtube-nocookie.com"].includes(hostname)
  ) {
    const [kind, videoId] = url.pathname.split("/").filter(Boolean);
    if (kind === "embed") return videoId || null;
  }
  return null;
}

async function loadPlaylistVideos(cid) {
  const playlistKey = String(cid);
  videoData[playlistKey] = [];
  renderVideoList();
  renderSelectedVideo();
  if ($("#annotationDatasetSelect").value === playlistKey) {
    $("#newVideoUrl").disabled = true;
    $("#addVideoButton").disabled = true;
  }

  try {
    const rows = await loadDirectoryObjects(cid);
    if (!Array.isArray(rows)) {
      throw new Error("CO API 回傳格式錯誤。");
    }
    videoData[playlistKey] = rows.map((row) => parsePlaylistVideo(row, cid));
    if ($("#annotationDatasetSelect").value === playlistKey) {
      selectedVideoId = videoData[playlistKey][0]?.id || null;
      renderVideoList();
      renderSelectedVideo();
    }
  } finally {
    if ($("#annotationDatasetSelect").value === playlistKey) {
      const canAddVideo = playlistRecords.some(
        (playlist) => playlist.cid === cid
      );
      $("#newVideoUrl").disabled = !canAddVideo || videoCreateInProgress;
      $("#addVideoButton").disabled = !canAddVideo || videoCreateInProgress;
    }
  }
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
  updateRecordTimestampButton();
}

function renderAnnotationStatus() {
  $("#annotationStatus").textContent = annotationDirty
    ? "尚未儲存"
    : "已儲存";
  $("#annotationStatus").className = annotationDirty
    ? "badge badge-warning"
    : "badge badge-success";
}

function updateRecordTimestampButton() {
  const video = getSelectedVideo();
  $("#recordTimestampButton").disabled =
    !canAccessExperiments ||
    annotationDirty ||
    !video ||
    !youtubePlayerReady ||
    youtubePlayerVideoId !== video.id ||
    timestampSaveInProgress;
}

async function saveVideoTimestamps(video = getSelectedVideo()) {
  const playlistCid = Number($("#annotationDatasetSelect").value);
  if (
    !video ||
    !playlistRecords.some((playlist) => playlist.cid === playlistCid)
  ) {
    showToast("請先選擇 Playlist 和影片。");
    return false;
  }
  if (timestampSaveInProgress) return false;
  if (video.timestamps.some((timestamp) => !isValidTimestamp(timestamp))) {
    restorePersistedTimestamps(video);
    showToast("請輸入完整的 HH:MM:SS 時間點。");
    return false;
  }

  const groundTruth = video.timestamps.map(timestampToSeconds);
  timestampSaveInProgress = true;
  markAnnotationDirty();
  renderTimestampRows(video);
  updateRecordTimestampButton();

  try {
    const response = await fetch(
      new URL(
        `api/root/co/${encodeURIComponent(playlistCid)}/${encodeURIComponent(video.id)}/ground-truth`,
        window.location.href
      ),
      {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ground_truth: groundTruth })
      }
    );
    const result = await response.json();
    if (!response.ok) {
      throw new Error(
        typeof result.detail === "string"
          ? result.detail
          : `儲存時間點失敗（HTTP ${response.status}）。`
      );
    }
    if (result.oid !== Number(video.id)) {
      throw new Error("Ground Truth API 回傳的影片資料不一致。");
    }

    const savedTimestamps = parseGroundTruthSeconds(
      result.ground_truth
    ).map(secondsToTimestamp);
    video.timestamps = savedTimestamps;
    video.persistedTimestamps = [...savedTimestamps];
    for (const [cid, videos] of Object.entries(videoData)) {
      const cachedVideo = videos.find((item) => item.id === video.id);
      if (!cachedVideo) continue;
      cachedVideo.timestamps = [...savedTimestamps];
      cachedVideo.persistedTimestamps = [...savedTimestamps];
      invalidateDirectoryObjects(Number(cid));
    }
    annotationDirty = false;
    renderAnnotationStatus();
    return true;
  } catch (error) {
    video.timestamps = [...video.persistedTimestamps];
    annotationDirty = false;
    renderAnnotationStatus();
    console.error("儲存 Ground Truth 時間點失敗", error);
    showToast(
      error instanceof Error
        ? error.message
        : "儲存 Ground Truth 時間點失敗。"
    );
    return false;
  } finally {
    timestampSaveInProgress = false;
    updateRecordTimestampButton();
    if (getSelectedVideo()?.id === video.id) {
      renderTimestampRows(video);
      renderVideoList();
    }
  }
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
  updateRecordTimestampButton();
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
            updateRecordTimestampButton();
          }
        },
        onError: (event) => {
          if (generation !== youtubePlayerGeneration) return;
          youtubePlayerReady = false;
          updateRecordTimestampButton();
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
        ${escapeHTML(video.title)} · ${video.timestamps.length} 個時間點
      </option>
    `).join("")
    : `<option value="">尚無影片</option>`;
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
      ? "此 Playlist 目前沒有影片。"
      : "請先新增 Playlist。";
    $("#annotationStatus").textContent = "尚無影片";
    $("#annotationStatus").className = "badge badge-warning";
    preview.className = "video-preview";
    preview.innerHTML = `
      <div class="preview-icon">▶</div>
      <h4>${hasDataset ? "尚無影片" : "尚未選取 Playlist"}</h4>
      <p>${hasDataset ? "貼上 YouTube 網址即可新增影片。" : "新增或選取 Playlist 後即可管理影片。"}</p>
    `;
    $("#timestampList").innerHTML =
      `<div class="timestamp-empty">新增影片後即可記錄 Ground Truth 時間點。</div>`;
    $("#timestampSummary").textContent = "共 0 個 Ground Truth 時間點";
    return;
  }

  $("#selectedVideoTitle").textContent = video.title;
  const selectedPlaylist = playlistRecords.find(
    (playlist) =>
      String(playlist.cid) === $("#annotationDatasetSelect").value
  );
  $("#selectedVideoMeta").textContent = selectedPlaylist?.name || "Playlist";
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
  const timestampControlsDisabled =
    !canAccessExperiments || timestampSaveInProgress;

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
              ${timestampControlsDisabled ? "disabled" : ""}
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
              ${timestampControlsDisabled ? "disabled" : ""}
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
              ${timestampControlsDisabled ? "disabled" : ""}
            >
          </div>
          <button
            class="btn btn-small btn-danger remove-timestamp"
            type="button"
            data-index="${index}"
            ${timestampControlsDisabled ? "disabled" : ""}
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
      if (!value || value.split(":").some((part) => part.length !== 2)) {
        return;
      }
      if (!isValidTimestamp(value)) {
        showToast("分鐘和秒鐘需介於 00 至 59。");
        restorePersistedTimestamps(video);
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
      void saveVideoTimestamps(video);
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
      if (timestampSaveInProgress) return;
      const index = Number(button.dataset.index);
      video.timestamps.splice(index, 1);
      markAnnotationDirty();
      renderTimestampRows(video);
      renderVideoList();
      await saveVideoTimestamps(video);
    });
  });
}

function restorePersistedTimestamps(video) {
  video.timestamps = [...video.persistedTimestamps];
  if (getSelectedVideo()?.id !== video.id) return;
  annotationDirty = false;
  renderAnnotationStatus();
  updateRecordTimestampButton();
  renderTimestampRows(video);
  renderVideoList();
}

function discardUncommittedTimestampEdits() {
  if (!annotationDirty || timestampSaveInProgress) return;

  for (const videos of Object.values(videoData)) {
    for (const video of videos) {
      video.timestamps = [...video.persistedTimestamps];
    }
  }
  annotationDirty = false;
}

function isValidTimestamp(value) {
  return /^\d{2}:[0-5]\d:[0-5]\d$/.test(value);
}

function secondsToTimestamp(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return [
    String(hours).padStart(2, "0"),
    String(minutes).padStart(2, "0"),
    String(remainingSeconds).padStart(2, "0")
  ].join(":");
}

function timestampToSeconds(timestamp) {
  const [hours, minutes, seconds] = timestamp.split(":").map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

async function recordCurrentTimestamp() {
  const video = getSelectedVideo();
  if (
    !video ||
    !canAccessExperiments ||
    !youtubePlayerReady ||
    !youtubePlayer ||
    youtubePlayerVideoId !== video.id
  ) {
    showToast("請先選取可播放的影片。");
    return;
  }
  if (timestampSaveInProgress) return;

  const seconds = Math.floor(youtubePlayer.getCurrentTime());
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 359999) {
    showToast("無法讀取有效的影片時間。");
    return;
  }
  if (
    video.timestamps.some(
      (timestamp) =>
        isValidTimestamp(timestamp) &&
        timestampToSeconds(timestamp) === seconds
    )
  ) {
    showToast("這個秒數已經記錄。");
    return;
  }

  video.timestamps.push(secondsToTimestamp(seconds));
  sortTimestamps(video.timestamps);
  markAnnotationDirty();
  renderTimestampRows(video);
  renderVideoList();
  if (await saveVideoTimestamps(video)) {
    showToast(`已記錄 ${secondsToTimestamp(seconds)}。`);
  }
}

function sortTimestamps(timestamps) {
  timestamps.sort(
    (first, second) =>
      timestampToSeconds(first) - timestampToSeconds(second)
  );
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

$("#newDatasetName").addEventListener("input", () => {
  $("#newDatasetName").setCustomValidity("");
  updateCreatePlaylistButton();
});

$("#createDatasetButton").addEventListener("click", () => {
  const nameInput = $("#newDatasetName");
  nameInput.value = "";
  nameInput.setCustomValidity("");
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
    nameInput.setCustomValidity("請輸入 Playlist 名稱");
    showToast("請輸入 Playlist 名稱。");
    nameInput.focus();
    nameInput.reportValidity();
    return;
  }
  nameInput.setCustomValidity("");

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
    try {
      await loadPlaylistVideos(result.cid);
    } catch (error) {
      console.error("Playlist 已建立，但影片清單載入失敗", error);
      showToast("Playlist 已建立，但目前無法載入影片清單。");
    }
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
    delete videoData[String(playlist.cid)];
    invalidateDirectoryObjects(playlist.cid);
    invalidateChildDirectories(annotationDirectory.cid);
    renderPlaylistOptions();
    $("#playlistStatus").textContent = playlistRecords.length
      ? `目前有 ${playlistRecords.length} 個 Playlist，新增後會掛在「影片標註」底下。`
      : "目前沒有 Playlist；新增後會掛在「影片標註」底下。";
    const selectedCid = Number($("#annotationDatasetSelect").value);
    if (selectedCid) {
      try {
        await loadPlaylistVideos(selectedCid);
      } catch (error) {
        console.error("Playlist 已刪除，但影片清單載入失敗", error);
        showToast("Playlist 已刪除，但目前無法載入其他 Playlist 的影片。");
      }
    }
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

function isSupportedYouTubeUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    return [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "youtube-nocookie.com",
      "www.youtube-nocookie.com",
      "youtu.be"
    ].includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

$("#newVideoUrl").addEventListener("input", () => {
  $("#newVideoUrl").setCustomValidity("");
});

async function addVideoToPlaylist() {
  if (videoCreateInProgress) return;

  const playlistCid = Number($("#annotationDatasetSelect").value);
  const sourceUrlInput = $("#newVideoUrl");
  const sourceUrl = sourceUrlInput.value.trim();
  if (!playlistRecords.some((playlist) => playlist.cid === playlistCid)) {
    showToast("請先選擇 Playlist。");
    return;
  }
  if (!sourceUrl) {
    sourceUrlInput.setCustomValidity("請貼上 YouTube 影片網址");
    showToast("請貼上 YouTube 影片網址。");
    sourceUrlInput.focus();
    sourceUrlInput.reportValidity();
    return;
  }
  if (!isSupportedYouTubeUrl(sourceUrl)) {
    sourceUrlInput.setCustomValidity("請輸入有效的 YouTube 影片網址");
    showToast("請輸入有效的 YouTube 影片網址。");
    sourceUrlInput.focus();
    sourceUrlInput.reportValidity();
    return;
  }
  sourceUrlInput.setCustomValidity("");

  videoCreateInProgress = true;
  $("#newVideoUrl").disabled = true;
  $("#addVideoButton").disabled = true;
  try {
    const response = await fetch(
      new URL(
        `api/root/co/${encodeURIComponent(playlistCid)}`,
        window.location.href
      ),
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_url: sourceUrl })
      }
    );
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 409) {
        throw new Error("此影片已存在於所選 Playlist。");
      }
      if (response.status === 403) {
        throw new Error("目前帳號沒有新增影片的權限。");
      }
      throw new Error(
        typeof result.detail === "string"
          ? result.detail
          : `新增影片失敗（HTTP ${response.status}）。`
      );
    }

    const video = parsePlaylistVideo(result, playlistCid);
    const videos = videoData[String(playlistCid)] || [];
    if (videos.some((item) => item.id === video.id)) {
      throw new Error("影片已存在於目前清單中，請重新載入頁面。");
    }
    videos.push(video);
    videoData[String(playlistCid)] = videos;
    invalidateDirectoryObjects(playlistCid);
    selectedVideoId = video.id;
    renderVideoList();
    renderSelectedVideo();
    $("#newVideoUrl").value = "";
    showToast(`影片「${video.title}」已新增。`);
  } catch (error) {
    console.error("新增影片失敗", error);
    showToast(
      error instanceof Error ? error.message : "新增影片失敗。"
    );
  } finally {
    videoCreateInProgress = false;
    const hasPlaylist = playlistRecords.some(
      (playlist) =>
        playlist.cid === Number($("#annotationDatasetSelect").value)
    );
    $("#newVideoUrl").disabled = !hasPlaylist;
    $("#addVideoButton").disabled = !hasPlaylist;
  }
}

$("#addVideoButton").addEventListener("click", addVideoToPlaylist);

$("#annotationDatasetSelect").addEventListener("change", () => {
  discardUncommittedTimestampEdits();
  selectedVideoId = null;
  renderVideoList();
  renderSelectedVideo();
  const playlistCid = Number($("#annotationDatasetSelect").value);
  if (playlistCid) {
    loadPlaylistVideos(playlistCid).catch((error) => {
      console.error("載入 Playlist 影片失敗", error);
      showToast(
        error instanceof Error ? error.message : "無法載入 Playlist 影片。"
      );
    });
  }
});

$("#videoList").addEventListener("change", () => {
  discardUncommittedTimestampEdits();
  selectedVideoId = $("#videoList").value || null;
  renderVideoList();
  renderSelectedVideo();
});

$("#removeVideoButton").addEventListener("click", removeSelectedVideo);

$("#recordTimestampButton").addEventListener("click", recordCurrentTimestamp);
