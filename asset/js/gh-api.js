/**
 * GitHub API 封装（纯浏览器端，无需任何后端）
 *
 * 所有请求都直接用当前浏览器发出，令牌只保存在本机 localStorage，
 * 不会经过任何第三方服务器。
 */
(function (global) {
  "use strict";

  const GH_API = "https://api.github.com";
  const STORAGE_KEY = "ghimg.settings";

  const DEFAULTS = {
    owner: "",
    repo: "",
    branch: "main",
    path: "images",
    token: ""
  };

  const TYPE_EXT = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/bmp": "bmp",
    "image/avif": "avif",
    "image/svg+xml": "svg",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/x-msvideo": "avi",
    "video/webm": "webm"
  };

  const ALLOWED_EXT = new Set([
    "jpg", "jpeg", "png", "gif", "webp", "bmp", "avif", "svg",
    "mp4", "mov", "avi", "webm"
  ]);

  /* ------------------------------------------------------------------ */
  /* 配置                                                                */
  /* ------------------------------------------------------------------ */

  /**
   * 从当前地址推断仓库信息。
   * https://user.github.io/repo/  -> owner=user, repo=repo
   * https://user.github.io/       -> owner=user, repo=user.github.io
   * 自定义域名无法推断，返回空值让用户手填。
   */
  function guessRepo() {
    const host = location.hostname;
    const segments = location.pathname.split("/").filter(Boolean);
    const m = host.match(/^([^.]+)\.github\.io$/i);
    if (!m) {
      return { owner: "", repo: "" };
    }
    const owner = m[1];
    if (segments.length > 1) {
      return { owner: owner, repo: segments[0] };
    }
    return { owner: owner, repo: owner + ".github.io" };
  }

  function loadSettings() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
    } catch (e) {
      saved = {};
    }
    const guessed = guessRepo();
    return Object.assign({}, DEFAULTS, guessed, saved);
  }

  function saveSettings(settings) {
    const data = Object.assign({}, DEFAULTS, settings);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return data;
  }

  function clearSettings() {
    localStorage.removeItem(STORAGE_KEY);
  }

  function isReady(settings) {
    return !!(settings && settings.owner && settings.repo && settings.token);
  }

  function normalizeDir(dir) {
    return String(dir || "").replace(/^\/+|\/+$/g, "");
  }

  /* ------------------------------------------------------------------ */
  /* 文件名与链接                                                        */
  /* ------------------------------------------------------------------ */

  function extOf(name) {
    const m = String(name || "").match(/\.([A-Za-z0-9]+)$/);
    return m ? m[1].toLowerCase() : "";
  }

  /**
   * 生成仓库内文件名：<原文件名 ASCII 化>-<时间戳>-<随机串>.<扩展名>
   * 中文名会被丢弃，因为 URL 里长期使用多字节文件名容易出兼容问题。
   */
  function makeName(originalName, contentType) {
    let ext = extOf(originalName);
    if (!ALLOWED_EXT.has(ext)) ext = TYPE_EXT[(contentType || "").toLowerCase()] || "";
    if (!ALLOWED_EXT.has(ext)) {
      throw new Error("不支持的文件类型：" + (contentType || extOf(originalName) || "未知"));
    }

    const base = String(originalName || "")
      .replace(/\.[^.]*$/, "")
      .normalize("NFKD")
      .replace(/[^\x20-\x7E]/g, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-_.]+|[-_.]+$/g, "")
      .slice(0, 40);

    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp =
      "" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
      pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    const rand = Math.random().toString(36).slice(2, 8);

    return (base || "img") + "-" + stamp + "-" + rand + "." + ext;
  }

  /** 站点根地址：当前页面所在目录，兼容 user.github.io/repo/ 这类子路径部署 */
  function siteBase() {
    return new URL(".", location.href).href;
  }

  function buildUrls(settings, name) {
    const dir = normalizeDir(settings.path);
    const repoPath = dir ? dir + "/" + encodeURIComponent(name) : encodeURIComponent(name);
    const branch = settings.branch || "main";

    return {
      pages: siteBase() + repoPath,
      raw: "https://raw.githubusercontent.com/" + settings.owner + "/" + settings.repo + "/" + branch + "/" + repoPath,
      cdn: "https://cdn.jsdelivr.net/gh/" + settings.owner + "/" + settings.repo + "@" + branch + "/" + repoPath
    };
  }

  /* ------------------------------------------------------------------ */
  /* 底层请求                                                            */
  /* ------------------------------------------------------------------ */

  function apiHeaders(token) {
    return {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
  }

  /** 用 XHR 而不是 fetch，是为了拿到上传进度 */
  function request(options) {
    return new Promise(function (resolve, reject) {
      const xhr = new XMLHttpRequest();
      xhr.open(options.method, options.url, true);
      xhr.timeout = options.timeout || 180000;

      const headers = options.headers || {};
      Object.keys(headers).forEach(function (key) {
        xhr.setRequestHeader(key, headers[key]);
      });

      xhr.onload = function () {
        let data = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch (e) {
          data = null;
        }
        resolve({
          status: xhr.status,
          ok: xhr.status >= 200 && xhr.status < 300,
          data: data,
          text: xhr.responseText || ""
        });
      };
      xhr.onerror = function () {
        reject(new Error("网络请求失败：可能是网络中断，或被浏览器插件拦截。"));
      };
      xhr.ontimeout = function () {
        reject(new Error("请求超时，GitHub 响应太慢或网络不稳定。"));
      };
      if (typeof options.onProgress === "function" && xhr.upload) {
        xhr.upload.onprogress = function (event) {
          if (event.lengthComputable && event.total > 0) {
            options.onProgress(Math.min(1, event.loaded / event.total));
          }
        };
      }

      xhr.send(options.body === undefined ? null : options.body);
    });
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** 把 GitHub 的错误响应翻译成能看懂的中文 */
  function explain(res, settings) {
    const msg = (res.data && res.data.message) || "";
    if (res.status === 401) {
      return "令牌无效或已过期（401）。请重新生成 fine-grained token，并确保勾选了目标仓库的 Contents: Read and write 权限。";
    }
    if (res.status === 403) {
      if (/rate limit/i.test(msg)) {
        return "触发了 GitHub 接口频率限制（403）。令牌方式为每小时 5000 次，等一会儿再试，或减少并发上传数量。";
      }
      return "令牌没有该仓库的写入权限（403）。请检查 token 的 Repository access 是否包含 " + settings.owner + "/" + settings.repo + "，权限是否为 Contents: Read and write。";
    }
    if (res.status === 404) {
      return "仓库或分支不存在（404）。请确认仓库 " + settings.owner + "/" + settings.repo + " 已创建，分支 " + (settings.branch || "main") + " 存在且已提交过内容。";
    }
    if (res.status === 413) {
      return "文件太大，GitHub 拒绝接收（413）。";
    }
    if (res.status === 422) {
      return "GitHub 拒绝了这次提交（422）：" + (msg || "参数不合法");
    }
    return "GitHub 返回 " + res.status + (msg ? "：" + msg : "") ;
  }

  function contentUrl(settings, path) {
    return (
      GH_API + "/repos/" + settings.owner + "/" + settings.repo + "/contents/" +
      path.split("/").map(encodeURIComponent).join("/")
    );
  }

  /* ------------------------------------------------------------------ */
  /* 具体接口                                                            */
  /* ------------------------------------------------------------------ */

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () {
        const result = String(reader.result || "");
        const idx = result.indexOf(",");
        resolve(idx === -1 ? result : result.slice(idx + 1));
      };
      reader.onerror = function () {
        reject(new Error("读取文件失败：" + (file && file.name)));
      };
      reader.readAsDataURL(file);
    });
  }

  async function getFileSha(settings, path) {
    const url = contentUrl(settings, path) + "?ref=" + encodeURIComponent(settings.branch || "main");
    const res = await request({ method: "GET", url: url, headers: apiHeaders(settings.token) });
    if (res.ok && res.data && res.data.sha) return res.data.sha;
    return null;
  }

  /**
   * 上传单个文件。
   * 并发写同一分支时 GitHub 可能返回 409（引用过期）；同名文件已存在会返回 422，
   * 这两种情况都会重试或补 sha 覆盖，避免用户看到随机失败。
   */
  async function putFile(settings, name, base64, onProgress) {
    const dir = normalizeDir(settings.path);
    const path = dir ? dir + "/" + name : name;
    const url = contentUrl(settings, path);
    const branch = settings.branch || "main";

    let sha = null;
    let lastError = "";

    for (let attempt = 0; attempt < 4; attempt++) {
      const payload = { message: "upload: " + name, content: base64, branch: branch };
      if (sha) payload.sha = sha;

      const res = await request({
        method: "PUT",
        url: url,
        headers: Object.assign({ "Content-Type": "application/json" }, apiHeaders(settings.token)),
        body: JSON.stringify(payload),
        onProgress: onProgress
      });

      if (res.ok) return res.data;

      // 同名文件已存在：拿到 sha 后覆盖提交
      if (res.status === 422 && !sha) {
        sha = await getFileSha(settings, path);
        if (sha) continue;
      }

      // 并发冲突 / 服务端临时错误：退避重试
      if (res.status === 409 || res.status >= 500) {
        lastError = explain(res, settings);
        await sleep(200 + attempt * 400 + Math.floor(Math.random() * 200));
        continue;
      }

      throw new Error(explain(res, settings));
    }

    throw new Error(lastError || "上传多次重试仍然失败，请稍后重试。");
  }

  /** 列出图床目录下的文件（只返回文件，不含子目录） */
  async function listFiles(settings) {
    const dir = normalizeDir(settings.path);
    const url =
      GH_API + "/repos/" + settings.owner + "/" + settings.repo + "/contents/"
      + (dir ? dir.split("/").map(encodeURIComponent).join("/") : "")
      + "?ref=" + encodeURIComponent(settings.branch || "main");

    const res = await request({ method: "GET", url: url, headers: apiHeaders(settings.token) });

    if (res.status === 404) return [];
    if (!res.ok) throw new Error(explain(res, settings));
    if (!Array.isArray(res.data)) return [];

    return res.data
      .filter(function (item) { return item.type === "file"; })
      .sort(function (a, b) { return (b.name || "").localeCompare(a.name || ""); });
  }

  async function deleteFile(settings, file) {
    const res = await request({
      method: "DELETE",
      url: contentUrl(settings, file.path),
      headers: Object.assign({ "Content-Type": "application/json" }, apiHeaders(settings.token)),
      body: JSON.stringify({
        message: "delete: " + file.name,
        sha: file.sha,
        branch: settings.branch || "main"
      })
    });

    if (!res.ok) throw new Error(explain(res, settings));
    return res.data;
  }

  /** 测试配置：先看仓库能否读取，再尝试列目录 */
  async function testConnection(settings) {
    if (!settings.owner || !settings.repo || !settings.token) {
      throw new Error("仓库所有者和仓库名、令牌都要填写。");
    }
    const repoUrl = GH_API + "/repos/" + settings.owner + "/" + settings.repo;
    const res = await request({ method: "GET", url: repoUrl, headers: apiHeaders(settings.token) });
    if (!res.ok) throw new Error(explain(res, settings));

    const files = await listFiles(settings);
    return {
      private: !!res.data.private,
      defaultBranch: res.data.default_branch,
      fileCount: files.length,
      canWrite: !!(res.data.permissions && res.data.permissions.push)
    };
  }

  global.GHApi = {
    GH_API: GH_API,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    clearSettings: clearSettings,
    isReady: isReady,
    guessRepo: guessRepo,
    makeName: makeName,
    buildUrls: buildUrls,
    fileToBase64: fileToBase64,
    putFile: putFile,
    listFiles: listFiles,
    deleteFile: deleteFile,
    testConnection: testConnection,
    normalizeDir: normalizeDir
  };
})(window);
