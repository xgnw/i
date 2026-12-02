/**
 * 上传页逻辑（纯前端）
 *
 * 流程：
 *   选择/拖拽/粘贴文件 -> bootstrap-fileinput 负责预览与移除
 *   点击"开始上传" -> 本脚本逐个调用 GitHub API 写入仓库 -> 生成三条外链
 *
 * 注意：fileinput 的 ajax 上传被关闭（showUpload: false），
 * 因为 GitHub API 不是表单接口，必须自己控制请求、进度和错误。
 */
(function () {
  "use strict";

  const $smfile = $("#file");
  const CONCURRENCY = 2;          // 同时上传的文件数，GitHub 并发写同一分支容易冲突
  const MAX_MB = 5;               // 与页面上标注的 5 MB 保持一致

  let settings = GHApi.loadSettings();
  let uploading = false;
  const results = [];             // 已上传文件的结果
  let queueIndex = 0;

  /* ------------------------------------------------------------------ */
  /* fileinput 初始化（只负责选择与预览）                                  */
  /* ------------------------------------------------------------------ */

  $.fn.fileinput.defaults.language = "zh";

  $smfile.fileinput({
    showUpload: false,
    showRemove: true,
    showZoom: true,
    showDrag: true,
    overwriteInitial: false,
    previewFileType: "image",
    maxFileSize: MAX_MB * 1024,
    maxFileCount: "100",
    autoOrientImage: true,
    allowedFileExtensions: ["jpeg", "jpg", "png", "gif", "bmp", "webp", "mp4", "mov", "avi"],
    browseClass: "btn btn-success",
    browseLabel: "选择图片或视频",
    browseIcon: '<i class="fas fa-images"></i> ',
    removeClass: "btn btn-danger",
    dropZoneTitle: "拖拽文件到这里<br>或将屏幕截图复制并粘贴到此处<br>支持多文件同时上传…"
  });

  $smfile.on("filebatchselected", updateHint);
  $smfile.on("fileclear", updateHint);
  $smfile.on("filecleared", updateHint);
  $smfile.on("filesuccessremove", updateHint);

  $("#start-upload").on("click", startUpload);

  /* ------------------------------------------------------------------ */
  /* 设置面板                                                            */
  /* ------------------------------------------------------------------ */

  function fillSettingsForm() {
    $("#cfg-owner").val(settings.owner || "");
    $("#cfg-repo").val(settings.repo || "");
    $("#cfg-branch").val(settings.branch || "main");
    $("#cfg-path").val(settings.path || "images");
    $("#cfg-token").val(settings.token || "");
  }

  function readSettingsForm() {
    return {
      owner: $("#cfg-owner").val().trim(),
      repo: $("#cfg-repo").val().trim(),
      branch: $("#cfg-branch").val().trim() || "main",
      path: $("#cfg-path").val().trim() || "images",
      token: $("#cfg-token").val().trim()
    };
  }

  function setConfigStatus(text, ok) {
    $("#cfg-status")
      .text(text)
      .removeClass("text-success text-danger text-muted")
      .addClass(ok === true ? "text-success" : ok === false ? "text-danger" : "text-muted");
  }

  $("#cfg-save").on("click", function () {
    settings = GHApi.saveSettings(readSettingsForm());
    setConfigStatus("设置已保存到本机浏览器。", true);
    updateHint();
  });

  $("#cfg-test").on("click", async function () {
    const btn = $(this).prop("disabled", true).text("测试中…");
    settings = GHApi.saveSettings(readSettingsForm());
    try {
      const info = await GHApi.testConnection(settings);
      setConfigStatus(
        "连接正常：分支 " + info.defaultBranch +
        "，目录下已有 " + info.fileCount + " 个文件，" +
        (info.canWrite ? "具备写入权限。" : "但账号没有写入权限，上传会失败。"),
        info.canWrite
      );
    } catch (err) {
      setConfigStatus(err.message, false);
    } finally {
      btn.prop("disabled", false).text("测试连接");
    }
  });

  function openSettings() {
    const el = document.getElementById("settings-panel");
    if (!el.classList.contains("show")) {
      new bootstrap.Collapse(el, { toggle: true });
    }
  }

  if (!GHApi.isReady(settings)) {
    openSettings();
    setConfigStatus("请先填写仓库信息和令牌，然后点「保存」。", false);
  }

  /* ------------------------------------------------------------------ */
  /* 上传                                                                */
  /* ------------------------------------------------------------------ */

  function currentFiles() {
    const stack = $smfile.fileinput("getFileStack") || {};
    return Object.keys(stack)
      .map(function (key) { return stack[key]; })
      .filter(function (file) { return file && typeof file.size === "number"; });
  }

  function updateHint() {
    const count = currentFiles().length;
    $("#start-upload").prop("disabled", uploading || count === 0);
    $("#queue-hint").text(count ? "已选择 " + count + " 个文件" : "选择文件后可开始上传");
  }

  async function startUpload() {
    if (uploading) return;

    const files = currentFiles();
    if (!files.length) {
      swal({ title: "还没有选择文件", text: "请先选择、拖入或粘贴图片。", icon: "info", button: "知道了" });
      return;
    }
    if (!GHApi.isReady(settings)) {
      openSettings();
      swal({
        title: "缺少上传配置",
        text: "请先在「设置」里填写仓库所有者和仓库名，以及一个有 Contents 写权限的令牌。",
        icon: "warning",
        button: "去设置"
      });
      return;
    }

    uploading = true;
    queueIndex = 0;
    $("#upload-queue").empty();
    updateHint();

    let cursor = 0;
    const worker = async function () {
      while (cursor < files.length) {
        const file = files[cursor++];
        await uploadOne(file);
      }
    };

    const runners = [];
    for (let i = 0; i < Math.min(CONCURRENCY, files.length); i++) runners.push(worker());
    await Promise.all(runners);

    uploading = false;
    $smfile.fileinput("clear");
    updateHint();
    if (results.length) {
      $("img.lazy").lazyload();
    }
  }

  function createRow(fileName) {
    const id = "up-" + (++queueIndex);
    const html =
      '<div class="upload-item" id="' + id + '">' +
      '<div class="d-flex justify-content-between small">' +
      '<span class="text-truncate" style="max-width:70%">' + escapeHtml(fileName) + "</span>" +
      '<span class="status">等待中</span>' +
      "</div>" +
      '<div class="progress"><div class="progress-bar" style="width:0%"></div></div>' +
      '<div class="err-msg small text-danger" style="display:none"></div>' +
      "</div>";
    $("#upload-queue").append(html);
    return $("#" + id);
  }

  function setRowState(row, text, cls) {
    row.find(".status").text(text).removeClass("ok err").addClass(cls || "");
  }

  async function uploadOne(file) {
    const row = createRow(file.name);

    if (file.size > MAX_MB * 1024 * 1024) {
      setRowError(row, "超过 " + MAX_MB + " MB，请先压缩再上传。");
      return;
    }

    let name;
    try {
      name = GHApi.makeName(file.name, file.type);
    } catch (err) {
      setRowError(row, err.message);
      return;
    }

    setRowState(row, "读取中…");
    let base64;
    try {
      base64 = await GHApi.fileToBase64(file);
    } catch (err) {
      setRowError(row, err.message);
      return;
    }

    setRowState(row, "上传中…");
    try {
      await GHApi.putFile(settings, name, base64, function (p) {
        row.find(".progress-bar").css("width", Math.round(p * 100) + "%");
      });
      row.find(".progress-bar").css("width", "100%").addClass("bg-success");
      setRowState(row, "已上传", "ok");

      results.push({ name: name, urls: GHApi.buildUrls(settings, name) });
      renderResults();
    } catch (err) {
      row.find(".progress-bar").removeClass("bg-success bg-info").addClass("bg-danger");
      setRowError(row, err.message);
    }
  }

  function setRowError(row, message) {
    row.find(".progress-bar").removeClass("bg-success").addClass("bg-danger");
    setRowState(row, "失败", "err");
    row.find(".err-msg").text(message).show();
    console.error("[upload]", message);
  }

  /* ------------------------------------------------------------------ */
  /* 结果渲染                                                            */
  /* ------------------------------------------------------------------ */

  function formatHtml(data) {
    const tpl = $("#image-template").html();
    return Handlebars.compile(tpl)(data);
  }

  function renderResults() {
    $("#imagedetail, #htmlcode, #bbcode, #markdown").html("");
    if (!results.length) {
      $("#showurl").hide();
      return;
    }

    results.forEach(function (item) {
      const urls = item.urls;
      const name = item.name;

      // 缩略图统一用 raw：新图在 Pages 上要等重新构建，raw 是立刻可用的
      $("#imagedetail").append(formatHtml({
        preview: urls.raw,
        a: urls.pages,
        b: urls.raw,
        c: urls.cdn
      }));

      $("#htmlcode").append(formatHtml({
        preview: urls.raw,
        a: '<img src="' + urls.pages + '" />',
        b: '<img src="' + urls.raw + '" />',
        c: '<img src="' + urls.cdn + '" />'
      }));

      $("#bbcode").append(formatHtml({
        preview: urls.raw,
        a: "[img]" + urls.pages + "[/img]",
        b: "[img]" + urls.raw + "[/img]",
        c: "[img]" + urls.cdn + "[/img]"
      }));

      $("#markdown").append(formatHtml({
        preview: urls.raw,
        a: "![" + name + "](" + urls.pages + ")",
        b: "![" + name + "](" + urls.raw + ")",
        c: "![" + name + "](" + urls.cdn + ")"
      }));
    });

    $("#showurl").show();
  }

  /* ------------------------------------------------------------------ */
  /* 粘贴上传                                                            */
  /* ------------------------------------------------------------------ */

  document.addEventListener("paste", function (event) {
    const clipboardData = event.clipboardData || (event.originalEvent && event.originalEvent.clipboardData);
    if (!clipboardData || !clipboardData.items) return;

    const images = [];
    const items = clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const blob = items[i].getAsFile();
        if (blob) images.push(blob);
      }
    }
    if (!images.length) return;

    event.preventDefault();
    swal({
      title: "提醒",
      text: "检测到 " + images.length + " 张粘贴的图片，是否上传？",
      icon: "warning",
      buttons: {
        cancel: { text: "取消", visible: true, closeModal: true },
        confirm: { text: "确定", value: true, visible: true, closeModal: true }
      }
    }).then(function (willUpload) {
      if (!willUpload) return;

      const files = images.map(function (blob, index) {
        const safeName = DOMPurify.sanitize(blob.name || ("paste-" + Date.now() + "-" + index + ".png"))
          .replace(/</g, "&lt;").replace(/>/g, "&gt;");
        return new File([blob], safeName, { type: blob.type || "image/png" });
      });

      $smfile.fileinput("readFiles", files);
      setTimeout(startUpload, 300);
    });
  });

  /* ------------------------------------------------------------------ */
  /* 页面小工具                                                          */
  /* ------------------------------------------------------------------ */

  window.DrawImage = function (imgEl, fitWidth, fitHeight) {
    const image = new Image();
    image.src = imgEl.src;
    if (image.width <= 0 || image.height <= 0) return;
    if (image.width <= 260 && image.height <= 260) return;

    if (image.width / image.height >= fitWidth / fitHeight) {
      if (image.width > fitWidth) {
        imgEl.width = fitWidth;
        imgEl.height = (image.height * fitWidth) / image.width;
      }
    } else if (image.height > fitHeight) {
      imgEl.height = fitHeight;
      imgEl.width = (image.width * fitHeight) / image.height;
    }
  };

  window.showImage = function (element) {
    const lightboxOverlay = document.getElementById("lightbox-overlay");
    const lightboxImage = document.getElementById("lightbox-image");
    if (!lightboxOverlay || !lightboxImage) return;
    lightboxImage.src = element.getAttribute("src");
    lightboxOverlay.style.display = "block";
  };

  const overlay = document.getElementById("lightbox-overlay");
  if (overlay) {
    overlay.addEventListener("click", function () {
      this.style.display = "none";
    });
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ------------------------------------------------------------------ */
  /* 启动                                                                 */
  /* ------------------------------------------------------------------ */

  fillSettingsForm();
  updateHint();
})();
