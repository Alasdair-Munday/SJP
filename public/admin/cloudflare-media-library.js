(() => {
  const mediaPathPrefixes = ["/images/uploads", "/images/profile-photos"];

  const normalizePath = (path) => {
    if (!path) return "/images/uploads";
    return path.startsWith("/") ? path : `/${path}`;
  };

  const isManagedPath = (path) =>
    mediaPathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

  const toAsset = (item) => ({
    id: item.path,
    name: item.name,
    path: item.path,
    url: item.path,
    displayURL: item.path,
    size: item.size,
  });

  const requestJson = async (url, options = {}) => {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || `Asset request failed with ${response.status}`);
    }

    return data;
  };

  const uploadAsset = async (file, targetFolder) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", normalizePath(targetFolder));

    return requestJson("/.netlify/functions/cdn-media", {
      method: "POST",
      body: formData,
    });
  };

  const chooseAsset = (asset, handlers) => {
    handlers.handleInsert(asset.path);
    handlers.handleClose();
  };

  const createDialog = ({ config, handlers, canSelect, imagesOnly }) => {
    const configuredFolder = normalizePath(config?.media_folder || "/images/uploads");
    const folder = isManagedPath(configuredFolder) ? configuredFolder : "/images/uploads";
    const documentsOnly = config?.downloads === true;
    const canShowDownloads = documentsOnly || !imagesOnly;
    const root = document.createElement("div");
    root.className = "sjp-media-library";
    root.innerHTML = `
      <div class="sjp-media-library__panel" role="dialog" aria-modal="true" aria-label="Cloudflare media library">
        <header class="sjp-media-library__header">
          <div>
            <strong>Cloudflare media library</strong>
          </div>
          <button type="button" data-close aria-label="Close media library">×</button>
        </header>
        <div class="sjp-media-library__tabs" aria-label="Media type" hidden>
          <button type="button" aria-pressed="true" data-images>Images</button>
          <button type="button" aria-pressed="false" data-downloads>Downloads</button>
        </div>
        <section data-image-panel>
          <label class="sjp-media-library__upload">
            <span>Upload image</span>
            <input type="file" accept="image/*" multiple />
          </label>
          <p class="sjp-media-library__status" data-status>Loading assets…</p>
          <div class="sjp-media-library__grid" data-grid></div>
        </section>
      </div>
    `;

    const style = document.createElement("style");
    style.textContent = `
      .sjp-media-library { position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; background: rgba(0, 0, 0, 0.48); font-family: system-ui, sans-serif; }
      .sjp-media-library__panel { width: min(960px, calc(100vw - 2rem)); max-height: min(760px, calc(100vh - 2rem)); overflow: auto; background: #fff; border-radius: 16px; box-shadow: 0 24px 90px rgba(0, 0, 0, 0.28); padding: 1.25rem; }
      .sjp-media-library__header { display: flex; align-items: start; justify-content: space-between; gap: 1rem; margin-bottom: 1rem; }
      .sjp-media-library [hidden] { display: none; }
      .sjp-media-library__tabs, .sjp-downloads__tools { display: flex; flex-wrap: wrap; gap: .75rem; margin-bottom: 1rem; }
      .sjp-media-library__tabs button, .sjp-downloads button { border: 1px solid #87909c; background: #fff; border-radius: 6px; padding: .35rem .65rem; cursor: pointer; }
      .sjp-media-library__tabs [aria-pressed="true"] { background: #1c2532; color: #fff; }
      .sjp-downloads__tools label { display: grid; gap: .25rem; }
      .sjp-downloads ul { list-style: none; margin: 0; padding: 0; }
      .sjp-downloads li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; padding: .65rem 0; border-top: 1px solid #e1e4e8; }
      .sjp-downloads li a { overflow-wrap: anywhere; }
      .sjp-downloads li div { display: flex; flex-wrap: wrap; gap: .4rem; }
      .sjp-media-library__header button { border: 0; background: #f0f1f3; border-radius: 999px; width: 2rem; height: 2rem; font-size: 1.35rem; cursor: pointer; }
      .sjp-media-library__upload { display: inline-flex; align-items: center; gap: .75rem; border: 1px dashed #87909c; border-radius: 12px; padding: .85rem 1rem; cursor: pointer; margin-bottom: 1rem; }
      .sjp-media-library__upload input { max-width: 18rem; }
      .sjp-media-library__status { color: #58606b; }
      .sjp-media-library__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: .85rem; }
      .sjp-media-library__asset { display: grid; gap: .5rem; border: 1px solid #e1e4e8; background: #fff; border-radius: 12px; padding: .5rem; cursor: pointer; text-align: left; }
      .sjp-media-library__asset:hover, .sjp-media-library__asset:focus-visible { outline: 3px solid #84c5f4; outline-offset: 1px; }
      .sjp-media-library__asset img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; background: #f3f4f6; }
      .sjp-media-library__asset span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .85rem; }
    `;

    const grid = root.querySelector("[data-grid]");
    const status = root.querySelector("[data-status]");
    const fileInput = root.querySelector("input[type='file']");

    const setStatus = (message) => {
      status.textContent = message;
    };

    const renderAssets = (items) => {
      grid.innerHTML = "";
      items.map(toAsset).forEach((asset) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "sjp-media-library__asset";
        const image = document.createElement("img");
        image.src = asset.path;
        image.alt = "";
        image.loading = "lazy";
        const name = document.createElement("span");
        name.title = asset.name;
        name.textContent = asset.name;
        button.append(image, name);
        button.addEventListener("click", () => chooseAsset(asset, handlers));
        grid.append(button);
      });
      setStatus(items.length ? `${items.length} assets available.` : "No assets found yet.");
    };

    const refresh = async () => {
      setStatus("Loading assets…");
      const data = await requestJson(`/.netlify/functions/cdn-media?folder=${encodeURIComponent(folder)}`);
      renderAssets(data.items || []);
    };

    root.querySelector("[data-close]").addEventListener("click", handlers.handleClose);
    root.addEventListener("click", (event) => {
      if (event.target === root) handlers.handleClose();
    });

    fileInput.addEventListener("change", async () => {
      const files = Array.from(fileInput.files || []);
      if (!files.length) return;

      try {
        setStatus(`Uploading ${files.length} image${files.length === 1 ? "" : "s"}…`);
        for (const file of files) {
          await uploadAsset(file, folder);
        }
        fileInput.value = "";
        await refresh();
      } catch (error) {
        setStatus(error.message);
      }
    });

    const trigger = document.activeElement;
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") handlers.handleClose();
    });
    document.body.append(style, root);
    const images = root.querySelector("[data-image-panel]");
    if (canShowDownloads) {
      const tabs = root.querySelector(".sjp-media-library__tabs");
      const imagesButton = root.querySelector("[data-images]");
      const downloadsButton = root.querySelector("[data-downloads]");
      const downloads = window.SJPDownloads({
        onSelect: canSelect ? (path) => chooseAsset({ path }, handlers) : undefined,
      });
      downloads.panel.hidden = true;
      images.after(downloads.panel);
      const showDownloads = (active) => {
        images.hidden = active;
        downloads.panel.hidden = !active;
        imagesButton.setAttribute("aria-pressed", String(!active));
        downloadsButton.setAttribute("aria-pressed", String(active));
        if (active) downloads.load();
      };
      tabs.hidden = documentsOnly;
      imagesButton.addEventListener("click", () => showDownloads(false));
      downloadsButton.addEventListener("click", () => showDownloads(true));
      if (documentsOnly) showDownloads(true);
    }
    if (!documentsOnly) refresh().catch((error) => setStatus(error.message));
    root.querySelector("[data-close]").focus();

    return { root, style, trigger };
  };

  let dialog;

  const hideDialog = () => {
    dialog?.root.remove();
    dialog?.style.remove();
    dialog?.trigger?.focus();
    dialog = undefined;
  };

  window.CMS.registerMediaLibrary({
    name: "cloudflare_netlify",
    init: ({ handleInsert }) => ({
      show: ({ config, id, imagesOnly }) => {
        hideDialog();
        dialog = createDialog({
          config,
          canSelect: Boolean(id),
          imagesOnly,
          handlers: {
            handleInsert,
            handleClose: hideDialog,
          },
        });
      },
      hide: hideDialog,
      enableStandalone: () => true,
    }),
  });
})();
