(() => {
  "use strict";

  const stage = document.getElementById("stage");
  const intro = document.getElementById("intro");
  const playButton = document.getElementById("play-button");
  const adbButton = document.getElementById("adb-button");
  const adbButtonLabel = document.getElementById("adb-button-label");
  const adbStatus = document.getElementById("adb-status");
  const statusDot = document.getElementById("status-dot");
  const previewLink = document.getElementById("preview-link");

  const player = document.getElementById("player");
  const videoFrame = document.getElementById("video-frame");
  const video = document.getElementById("video");
  const videoStatus = document.getElementById("video-status");

  const tvScreen = document.getElementById("tv-screen");
  const tvTitle = document.getElementById("tv-title");
  const tvMessage = document.getElementById("tv-message");
  const tvBack = document.getElementById("tv-back");
  const tvPreview = document.getElementById("tv-preview");

  const PHASE_LABELS = {
    idle: "Connect to ADB",
    connecting: "Connecting…",
    unauthorized: "Waiting for permission…",
    connected: "ADB connected",
    error: "Retry connection",
  };

  // GitHub Pages is static: the Python/ADB helper cannot run there, so the
  // page falls back to playing the video in the browser.
  const STATIC_HOST = /\.github\.io$/i.test(window.location.hostname);

  let adbState = { phase: "idle", message: "Not connected" };
  let pollTimer = 0;
  let loadingTimer = 0;
  let casting = false;
  let playerOpen = false;
  let autoPlayPending = true;
  let autoConnectStarted = false;
  let tvHideTimer = 0;

  function renderStatus(state) {
    adbState = state;
    const phase = state.phase || "idle";
    const connected = phase === "connected";

    statusDot.className = "status-dot is-" + phase;
    adbButtonLabel.textContent = PHASE_LABELS[phase] || PHASE_LABELS.idle;
    adbStatus.textContent = state.message || "";
    adbStatus.dataset.phase = phase;

    adbButton.disabled = phase === "connecting" || phase === "unauthorized";
    adbButton.classList.toggle("is-busy", phase === "connecting" || phase === "unauthorized");

    playButton.classList.toggle("is-locked", !connected);
    playButton.setAttribute("aria-disabled", connected ? "false" : "true");
    playButton.title = connected ? "Play on TV" : "Connect to ADB first";

    maybeAutoPlay();
  }

  function maybeAutoPlay() {
    if (!autoPlayPending || casting || playerOpen) {
      return;
    }
    if (adbState.phase !== "connected" || tvScreen.classList.contains("is-open")) {
      return;
    }

    autoPlayPending = false;
    window.setTimeout(() => {
      if (adbState.phase === "connected" && !casting && !playerOpen) {
        playOnTv(true);
      }
    }, 600);
  }

  function schedulePoll(ms) {
    window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(fetchStatus, ms);
  }

  async function fetchStatus() {
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("status request failed");
      }
      const state = await response.json();
      renderStatus(state);
      const fast = state.phase === "connecting" || state.phase === "unauthorized";
      schedulePoll(fast ? 1200 : 6000);
    } catch {
      renderStatus({
        phase: "error",
        message: "Helper not running. Double-click start.bat, then reload this page.",
      });
      schedulePoll(6000);
    }
  }

  async function connectAdb() {
    if (adbState.phase === "connecting" || adbState.phase === "unauthorized") {
      return;
    }

    adbButton.disabled = true;
    adbButtonLabel.textContent = "Connecting…";
    adbStatus.textContent = "Contacting the TV…";
    adbStatus.dataset.phase = "connecting";
    statusDot.className = "status-dot is-connecting";

    try {
      const response = await fetch("/api/connect", { method: "POST" });
      if (!response.ok) {
        throw new Error("connect request failed");
      }
      const state = await response.json();
      renderStatus(state);
    } catch {
      renderStatus({
        phase: "error",
        message: "Could not reach the local helper. Double-click start.bat, then reload.",
      });
    }

    schedulePoll(1200);
  }

  function showTvScreen({ title, message, isError = false, isBusy = false }) {
    if (tvHideTimer) {
      window.clearTimeout(tvHideTimer);
      tvHideTimer = 0;
    }
    tvTitle.textContent = title;
    tvMessage.textContent = message;
    tvScreen.classList.toggle("is-error", isError);
    tvScreen.classList.toggle("is-busy", isBusy);
    tvScreen.classList.add("is-open");
    tvScreen.setAttribute("aria-hidden", "false");
    tvBack.disabled = isBusy;
    tvPreview.hidden = !isError;
    if (!isBusy) {
      window.setTimeout(() => tvBack.focus({ preventScroll: true }), 120);
    }
  }

  function hideTvScreen() {
    if (tvBack.disabled) {
      return;
    }
    if (tvHideTimer) {
      window.clearTimeout(tvHideTimer);
      tvHideTimer = 0;
    }
    autoPlayPending = false;
    tvScreen.classList.remove("is-open", "is-error", "is-busy");
    tvScreen.setAttribute("aria-hidden", "true");
    playButton.focus({ preventScroll: true });
  }

  async function playOnTv(fromAuto = false) {
    if (casting) {
      return;
    }

    if (STATIC_HOST) {
      openLocalPlayer();
      return;
    }

    if (adbState.phase !== "connected") {
      adbStatus.textContent = "Connect to ADB first, then press the red button.";
      adbStatus.dataset.phase = "error";
      adbButton.classList.add("needs-attention");
      window.setTimeout(() => adbButton.classList.remove("needs-attention"), 1000);
      return;
    }

    autoPlayPending = false;
    casting = true;
    showTvScreen({
      title: "Sending video to your TV…",
      message: "This can take a few seconds. Keep the TV on and do not close this page.",
      isBusy: true,
    });

    try {
      const response = await fetch("/api/play", { method: "POST" });
      const result = await response.json();
      if (result.ok) {
        showTvScreen({
          title: "Playing on TV",
          message: result.message || "The video is playing on your TV.",
        });
        if (fromAuto) {
          tvHideTimer = window.setTimeout(() => {
            tvHideTimer = 0;
            if (!tvBack.disabled && tvScreen.classList.contains("is-open")) {
              hideTvScreen();
            }
          }, 4000);
        }
      } else {
        showTvScreen({
          title: "Couldn't play on TV",
          message: result.message || "Unknown error.",
          isError: true,
        });
      }
    } catch {
      showTvScreen({
        title: "Couldn't play on TV",
        message: "The local helper did not respond. Make sure start.bat is still running.",
        isError: true,
      });
    }

    casting = false;
  }

  function setVideoStatus(message) {
    if (message) {
      videoStatus.textContent = message;
      videoFrame.classList.add("has-status");
    } else {
      videoStatus.textContent = "";
      videoFrame.classList.remove("has-status");
    }
  }

  function clearLoadingTimer() {
    if (loadingTimer) {
      window.clearTimeout(loadingTimer);
      loadingTimer = 0;
    }
  }

  function showVideoError() {
    clearLoadingTimer();
    setVideoStatus(
      "Could not load video.mp4. Make sure the file is next to index.html and that the helper is running. Press Esc to go back."
    );
  }

  function openLocalPlayer() {
    if (playerOpen) {
      return;
    }

    autoPlayPending = false;
    hideTvScreen();
    playerOpen = true;
    stage.classList.add("is-playing");
    player.classList.add("is-open");
    player.setAttribute("aria-hidden", "false");
    setVideoStatus("Loading video…");

    video.src = "video.mp4";
    video.load();

    const playback = video.play();
    if (playback) {
      playback.catch((error) => {
        if (error.name === "NotAllowedError") {
          clearLoadingTimer();
          setVideoStatus("");
        } else if (!video.error) {
          showVideoError();
        }
      });
    }

    clearLoadingTimer();
    loadingTimer = window.setTimeout(() => {
      if (video.readyState < 2) {
        showVideoError();
      }
    }, 12000);

    window.setTimeout(() => {
      video.focus({ preventScroll: true });
    }, 350);
  }

  function closeLocalPlayer() {
    if (!playerOpen) {
      return;
    }

    playerOpen = false;
    clearLoadingTimer();
    stage.classList.remove("is-playing");
    player.classList.remove("is-open");
    player.setAttribute("aria-hidden", "true");
    setVideoStatus("");

    video.pause();
    video.removeAttribute("src");
    video.load();

    window.setTimeout(() => {
      if (!playerOpen) {
        previewLink.focus({ preventScroll: true });
      }
    }, 320);
  }

  playButton.addEventListener("click", playOnTv);
  adbButton.addEventListener("click", connectAdb);
  previewLink.addEventListener("click", openLocalPlayer);
  tvBack.addEventListener("click", hideTvScreen);
  tvPreview.addEventListener("click", openLocalPlayer);

  video.addEventListener("playing", () => {
    clearLoadingTimer();
    setVideoStatus("");
  });

  video.addEventListener("canplay", () => {
    clearLoadingTimer();
    setVideoStatus("");
  });

  video.addEventListener("error", () => {
    if (playerOpen) {
      showVideoError();
    }
  });

  player.addEventListener("click", (event) => {
    if (event.target === player) {
      closeLocalPlayer();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    if (playerOpen) {
      closeLocalPlayer();
    } else if (tvScreen.classList.contains("is-open") && !casting) {
      hideTvScreen();
    }
  });

  async function bootstrap() {
    if (STATIC_HOST) {
      renderStatus({
        phase: "idle",
        message:
          "GitHub Pages preview — ADB casting needs start.bat running on your PC. The red button plays the video here.",
      });
      adbButton.disabled = true;
      adbButtonLabel.textContent = "ADB needs local helper";
      playButton.classList.remove("is-locked");
      playButton.setAttribute("aria-disabled", "false");
      playButton.title = "Play video here";
      return;
    }

    await fetchStatus();
    if (adbState.phase !== "connected" && !autoConnectStarted) {
      autoConnectStarted = true;
      connectAdb();
    }
  }

  bootstrap();
})();
