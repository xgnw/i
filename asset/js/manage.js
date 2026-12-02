/**
 * 管理页逻辑：直接读仓库目录，删除操作会真实删除 GitHub 上的文件
 */
(function () {
  "use strict";

  let settings = GHApi.loadSettings();
  let files = [];

  /* ------------------------------------------------------------------ */
  /* 设置                                                                */
  /* ------------------------------------------------------------------ */

  function fillForm() {
    $("#cfg-owner").val(settings.owner || "");
    $("#cfg-repo").val(settings.repo || "");
    $("#cfg-branch").val(settings.branch || "main");
    $("#cfg-path").val(settings.path || "images");
    $("#cfg-token").val(settings.token || "");
  }

  function readForm() {
    return {
      owner: $("#cfg-owner").val().trim(),
      repo: $("#cfg-repo").val().trim(),
      branch: $("#cfg-branch").val().trim() || "main",
      path: $("#cfg-path").val().trim() || "images",
      token: $("#cfg-token").val().trim()
    };
  }

  function setStatus(text, ok) {
    $("#cfg-status")
      .text(text)
      .removeClass("text-success text-danger text-muted")
      .addClass(ok === true ? "text-success" : ok === false ? "text-danger" : "text-muted");
  }

  $("#cfg-save").on("click", function () {
    settings = GHApi.saveSettings(readForm());
    setStatus("设置已保存。", true);
    load();
  });

  $("#cfg-test").on("click", async function () {
    const btn = $(this).prop("disabled", true).text("测试中…");
    settings = GHApi.saveSettings(readForm());
    try {
      const info = await GHApi.testConnection(settings);
      setStatus("连接正常，目录下 " + info.fileCount + " 个文件，" + (info.canWrite ? "具备写入权限。" : "没有写入权限。"), info.canWrite);
    } catch (err) {
      setStatus(err.message, false);
    } finally {
      btn.prop("disabled", false).text("测试连接");
    }
  });

  function openSettings() {
    const el = document.getElementById("settings-panel");
    if (!el.classList.contains("show")) new bootstrap.Collapse(el, { toggle: true });
  }

  /* ------------------------------------------------------------------ */
  /* 列表                                                                */
  /* ------------------------------------------------------------------ */

  $("#refresh").on("click", load);

  async function load() {
    files = [];
    $("#file-body").empty();
    $("#file-table").hide();
    $("#empty").hide();
    $("#alert-box").html("");

    if (!GHApi.isReady(settings)) {
      openSettings();
      setStatus("请先填写仓库信息和令牌。", false);
      return;
    }

    $("#summary").text("读取中…");
    const btn = $("#refresh").prop("disabled", true);

    try {
      files = await GHApi.listFiles(settings);
      render(files);
    } catch (err) {
      showAlert("读取失败：" + err.message);
      $("#summary").text("");
    } finally {
      btn.prop("disabled", false);
    }
  }

  function render(list) {
    const totalSize = list.reduce(function (sum, f) { return sum + (f.size || 0); }, 0);
    $("#summary").text("共 " + list.length + " 个文件，合计 " + formatSize(totalSize));

    if (!list.length) {
      $("#empty").show();
      $("#file-table").hide();
      return;
    }

    $("#empty").hide();
    $("#file-table").show();

    list.forEach(function (file) {
      const urls = GHApi.buildUrls(settings, file.name);
      const row = $("<tr>");

      row.append(
        '<td><img class="thumb" loading="lazy" src="' + escapeAttr(urls.raw) +
        '" onerror="this.style.opacity=0.2" alt=""></td>'
      );
      row.append("<td class='text-break'>" + escapeHtml(file.name) + "</td>");
      row.append("<td>" + formatSize(file.size) + "</td>");

      row.append(
        "<td class='link-cell'>" +
        copyRow("Pages", urls.pages) +
        copyRow("raw", urls.raw) +
        copyRow("CDN", urls.cdn) +
        "</td>"
      );

      const delBtn = $('<button class="btn btn-sm btn-outline-danger"><i class="fas fa-trash"></i> 删除</button>');
      delBtn.on("click", function () { confirmDelete(file, row); });
      row.append($("<td>").append(delBtn));

      $("#file-body").append(row);
    });
  }

  /** 生成一行只读链接；点击这一行即复制到剪贴板 */
  function copyRow(label, url) {
    return (
      '<div class="input-group input-group-sm mb-1">' +
      '<span class="input-group-text" style="width:52px;">' + label + "</span>" +
      '<input class="form-control" type="text" readonly value="' + escapeAttr(url) + '">' +
      "</div>"
    );
  }

  // 点击链接输入框即复制，省掉每行三个按钮
  $(document).on("click", ".link-cell input", function () {
    copyText(this.value, null);
    this.select();
  });

  function copyText(text, btn) {
    const done = function () {
      if (btn) {
        const old = btn.text();
        btn.text("已复制").prop("disabled", true);
        setTimeout(function () { btn.text(old).prop("disabled", false); }, 1200);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text); done(); });
    } else {
      fallbackCopy(text);
      done();
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* 忽略 */ }
    document.body.removeChild(ta);
  }

  function confirmDelete(file, row) {
    swal({
      title: "确认删除？",
      text: "将从 GitHub 仓库中真实删除 " + file.name + "，删除后该外链立即失效。",
      icon: "warning",
      buttons: {
        cancel: { text: "取消", visible: true, closeModal: true },
        confirm: { text: "删除", value: true, visible: true, closeModal: true }
      }
    }).then(async function (ok) {
      if (!ok) return;
      try {
        await GHApi.deleteFile(settings, file);
        row.remove();
        files = files.filter(function (f) { return f.path !== file.path; });
        render(files);
      } catch (err) {
        showAlert("删除失败：" + err.message);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 工具                                                                */
  /* ------------------------------------------------------------------ */

  function showAlert(message) {
    $("#alert-box").html(
      '<div class="alert alert-danger d-flex justify-content-between align-items-start">' +
      "<div>" + escapeHtml(message) + "</div>" +
      '<button class="btn-close" type="button"></button>' +
      "</div>"
    );
    $("#alert-box .btn-close").on("click", function () { $("#alert-box").html(""); });
  }

  function formatSize(bytes) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(1)) + " " + units[i];
  }

  function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function escapeAttr(text) {
    return escapeHtml(text).replace(/'/g, "&#39;");
  }

  /* 启动 */
  fillForm();
  load();
})();
