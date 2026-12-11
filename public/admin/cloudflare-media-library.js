(() => {
  const mediaPathPrefixes = ["/images/uploads", "/images/profile-photos"];

  const normalizePath = (path) => {
    if (!path) return "/images/uploads";
    return path.startsWith("/") ? path : `/${path}`;
  };

  const isManagedPath = (path) =>
    mediaPathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

  const favouritesKey = "sjp-image-favourites";

  const readFavourites = () => {
    try {
      const paths = JSON.parse(localStorage.getItem(favouritesKey));
      return new Set(Array.isArray(paths) ? paths : []);
    } catch {
      return new Set();
    }
  };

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

  const tagsEndpoint = "/.netlify/functions/image-tags";
  const requestTags = async ({ signal, update } = {}) => {
    const headers = { Authorization: window.sjpCmsAuthorization() };
    if (update) headers["Content-Type"] = "application/json";
    const response = await fetch(tagsEndpoint, {
      signal,
      headers,
      cache: "no-store",
      method: update ? "PUT" : "GET",
      body: update ? JSON.stringify(update) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 409 && Array.isArray(data.tags)) return { conflict: data };
    if (!response.ok) throw new Error(data.error || "The image tags request failed.");
    return data;
  };

  const chooseAsset = (asset, handlers) => {
    handlers.handleInsert(asset.path);
    handlers.handleClose();
  };

  const createDialog = ({ config, handlers, canSelect, imagesOnly }) => {
    const configuredFolder = normalizePath(config?.media_folder || "/images/uploads");
    const initialFolder = isManagedPath(configuredFolder) ? configuredFolder : "/images/uploads";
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
          <div class="sjp-image-tools">
            <label>Search images <input type="search" data-image-search placeholder="Filename"></label>
            <label>Folder <select data-image-folder>
              <option value="/images/uploads">General uploads</option>
              <option value="/images/profile-photos">Profile photos</option>
            </select></label>
            <label>Sort by <select data-image-sort>
              <option value="newest">Recently updated</option>
              <option value="name">Filename A–Z</option>
            </select></label>
            <label data-tag-filter hidden>Tag <select data-image-tag>
              <option value="">All tags</option>
            </select></label>
            <label class="sjp-image-favourite-filter"><input type="checkbox" data-only-favourites> Favourites only</label>
          </div>
          <label class="sjp-media-library__upload">
            <span>Upload to this folder</span>
            <input type="file" accept="image/*" multiple />
          </label>
          <form class="sjp-image-tag-editor" data-tag-editor hidden>
            <label><strong data-tag-title></strong>
              <input type="text" data-tag-input placeholder="Christmas, Church building" autocomplete="off">
            </label>
            <small>Separate tags with commas. Clear the field to remove all tags.</small>
            <div>
              <button type="submit">Save tags</button>
              <button type="button" data-tag-cancel>Cancel</button>
            </div>
          </form>
          <p class="sjp-media-library__status" role="status" data-tag-status hidden></p>
          <p class="sjp-media-library__status" role="status" data-status>Loading assets…</p>
          <div class="sjp-media-library__grid" data-grid></div>
          <button class="sjp-image-more" type="button" data-more hidden>Show more images</button>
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
      .sjp-image-tools { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; margin-bottom: 1rem; }
      .sjp-image-tools label { display: grid; gap: .25rem; }
      .sjp-image-tools .sjp-image-favourite-filter { display: flex; align-items: center; align-self: center; }
      .sjp-image-card { min-width: 0; display: grid; gap: .35rem; align-content: start; }
      .sjp-image-card a { color: inherit; text-decoration: none; }
      .sjp-image-card [data-favourite], .sjp-image-more { border: 1px solid #87909c; background: #fff; border-radius: 6px; padding: .35rem .65rem; cursor: pointer; }
      .sjp-image-card [aria-pressed="true"] { background: #fff3c2; }
      .sjp-image-tag-editor { display: grid; gap: .4rem; padding: .85rem; background: #f3f4f6; border-radius: 8px; }
      .sjp-image-tag-editor label { display: grid; gap: .25rem; }
      .sjp-image-tag-editor button, .sjp-image-card [data-edit-tags] { border: 1px solid #87909c; background: #fff; border-radius: 6px; padding: .35rem .65rem; cursor: pointer; }
      .sjp-image-card__tags { margin: 0; font-size: .8rem; overflow-wrap: anywhere; }
      .sjp-image-more { margin-top: 1rem; }
      .sjp-media-library__asset { display: grid; min-width: 0; width: 100%; gap: .5rem; border: 1px solid #e1e4e8; background: #fff; border-radius: 12px; padding: .5rem; cursor: pointer; text-align: left; }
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

    const search = root.querySelector("[data-image-search]");
    const folderSelect = root.querySelector("[data-image-folder]");
    const sort = root.querySelector("[data-image-sort]");
    const onlyFavourites = root.querySelector("[data-only-favourites]");
    const more = root.querySelector("[data-more]");
    const tagFilter = root.querySelector("[data-image-tag]");
    const tagFilterLabel = root.querySelector("[data-tag-filter]");
    const tagEditor = root.querySelector("[data-tag-editor]");
    const tagTitle = root.querySelector("[data-tag-title]");
    const tagInput = root.querySelector("[data-tag-input]");
    const tagStatus = root.querySelector("[data-tag-status]");
    const tagSave = tagEditor.querySelector('button[type="submit"]');
    const tagCancel = root.querySelector("[data-tag-cancel]");
    const tagRequests = new AbortController();
    const canEditTags = window.location.origin === "https://stjohnspark.org";
    let tagsByPath;
    let editingAsset;
    let savingTags = false;

    const setTagStatus = (message) => {
      tagStatus.hidden = !message;
      tagStatus.textContent = message;
    };

    const closeTagEditor = ({ restoreFocus = true } = {}) => {
      const path = editingAsset?.path;
      editingAsset = undefined;
      tagEditor.hidden = true;
      if (restoreFocus) {
        const button = [...grid.querySelectorAll("[data-edit-tags]")].find(
          (candidate) => candidate.dataset.editTags === path,
        );
        (button || tagFilter).focus();
      }
    };

    const editTags = (asset) => {
      if (savingTags || uploading) return;
      editingAsset = asset;
      tagTitle.textContent = "Tags for " + asset.name;
      tagInput.value = (tagsByPath[asset.path] || []).join(", ");
      tagEditor.hidden = false;
      setTagStatus("");
      tagInput.focus();
      tagInput.scrollIntoView({ block: "nearest" });
    };

    const renderTagOptions = () => {
      if (!tagsByPath || !items) return;
      const selected = tagFilter.value;
      const labels = new Map();
      for (const item of items) {
        for (const label of tagsByPath[item.path] || []) labels.set(label.toLowerCase(), label);
      }
      if (selected && !labels.has(selected)) labels.set(selected, tagFilter.selectedOptions[0].textContent);
      const options = [...labels].sort((a, b) => a[1].localeCompare(b[1], "en"));
      tagFilter.replaceChildren(new Option("All tags", ""), ...options.map(([key, label]) => new Option(label, key)));
      tagFilter.value = selected;
      tagFilterLabel.hidden = false;
    };

    if (!mediaPathPrefixes.includes(initialFolder)) {
      folderSelect.add(new Option(initialFolder, initialFolder));
    }
    folderSelect.value = initialFolder;

    const favourites = readFavourites();
    const pageSize = 48;
    let items;
    let visibleCount = pageSize;
    let listing;
    let uploading = false;

    const searchTerms = (value) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const byName = (a, b) => a.name.localeCompare(b.name, "en", { numeric: true });
    const byRecent = (a, b) =>
      (b.lastModified || "").localeCompare(a.lastModified || "") || byName(a, b);

    const renderAssets = () => {
      grid.replaceChildren();
      more.hidden = true;
      if (!items) return;

      renderTagOptions();
      const selectedTag = tagFilter.value;
      const terms = searchTerms(search.value);
      const matches = items
        .filter((item) => (!onlyFavourites.checked || favourites.has(item.path)) &&
          (!selectedTag || tagsByPath[item.path]?.some((tag) => tag.toLowerCase() === selectedTag)) &&
          terms.every((term) => searchTerms(item.name).some((word) => word.includes(term))))
        .sort(sort.value === "name" ? byName : byRecent);

      for (const asset of matches.slice(0, visibleCount)) {
        const card = document.createElement("div");
        card.className = "sjp-image-card";
        const assetPath = asset.path.split("/").map(encodeURIComponent).join("/");
        const open = document.createElement(canSelect ? "button" : "a");
        open.className = "sjp-media-library__asset";
        if (canSelect) {
          open.type = "button";
          open.addEventListener("click", () => chooseAsset(asset, handlers));
        } else {
          open.href = assetPath;
          open.target = "_blank";
          open.rel = "noopener";
        }
        const image = document.createElement("img");
        image.src = assetPath;
        image.alt = "";
        image.loading = "lazy";
        const name = document.createElement("span");
        name.title = asset.name;
        name.textContent = asset.name;
        open.append(image, name);

        const favourite = document.createElement("button");
        favourite.type = "button";
        favourite.dataset.favourite = "";
        favourite.textContent = "Favourite";
        favourite.setAttribute("aria-label", "Favourite " + asset.name);
        const updateFavourite = () => favourite.setAttribute("aria-pressed", String(favourites.has(asset.path)));
        updateFavourite();
        favourite.addEventListener("click", () => {
          if (favourites.has(asset.path)) favourites.delete(asset.path);
          else favourites.add(asset.path);
          let stored = true;
          try {
            localStorage.setItem(favouritesKey, JSON.stringify([...favourites]));
          } catch {
            stored = false;
          }
          if (onlyFavourites.checked) {
            renderAssets();
            onlyFavourites.focus();
          } else {
            updateFavourite();
          }
          if (!stored) setStatus("The browser could only save this favourite for this session.");
        });
        card.append(open, favourite);
        if (tagsByPath?.[asset.path]?.length) {
          const labels = document.createElement("p");
          labels.className = "sjp-image-card__tags";
          labels.textContent = tagsByPath[asset.path].join(", ");
          card.append(labels);
        }
        if (tagsByPath && canEditTags) {
          const edit = document.createElement("button");
          edit.type = "button";
          edit.dataset.editTags = asset.path;
          edit.textContent = "Edit tags";
          edit.setAttribute("aria-label", "Edit tags for " + asset.name);
          edit.addEventListener("click", () => editTags(asset));
          card.append(edit);
        }
        grid.append(card);
      }

      more.hidden = matches.length <= visibleCount;
      setStatus(matches.length
        ? "Showing " + Math.min(matches.length, visibleCount) + " of " + matches.length + " images."
        : "No images match in this folder.");
    };

    const resetResults = () => {
      visibleCount = pageSize;
      renderAssets();
    };
    search.addEventListener("input", resetResults);
    sort.addEventListener("change", resetResults);
    onlyFavourites.addEventListener("change", resetResults);
    tagFilter.addEventListener("change", resetResults);
    tagCancel.addEventListener("click", () => closeTagEditor());
    tagEditor.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!editingAsset || savingTags || uploading) return;
      const path = editingAsset.path;
      const tags = tagInput.value.split(",").map((tag) => tag.trim()).filter(Boolean);
      savingTags = tagInput.disabled = tagSave.disabled = tagCancel.disabled = true;
      folderSelect.disabled = fileInput.disabled = true;
      setTagStatus("Saving image tags…");
      try {
        const result = await requestTags({
          signal: tagRequests.signal,
          update: { path, tags, previousTags: tagsByPath[path] || [] },
        });
        if (tagRequests.signal.aborted) return;
        tagsByPath[path] = result.conflict?.tags ?? result.tags;
        renderAssets();
        if (result.conflict) {
          tagInput.value = result.conflict.tags.join(", ");
          setTagStatus(result.conflict.error);
        } else {
          closeTagEditor();
          setTagStatus("Image tags saved.");
        }
      } catch (error) {
        if (!tagRequests.signal.aborted) setTagStatus(error.message);
      } finally {
        savingTags = tagInput.disabled = tagSave.disabled = tagCancel.disabled = false;
        folderSelect.disabled = fileInput.disabled = uploading;
        if (editingAsset && !tagEditor.closest("[hidden]")) tagInput.focus();
      }
    });

    const loadTags = async () => {
      try {
        const data = await requestTags({ signal: tagRequests.signal });
        if (tagRequests.signal.aborted) return;
        tagsByPath = data.tagsByPath;
        renderAssets();
      } catch (error) {
        if (!tagRequests.signal.aborted) setTagStatus(error.message);
      }
    };
    more.addEventListener("click", () => {
      const firstNewImage = visibleCount;
      visibleCount += pageSize;
      renderAssets();
      grid.children[firstNewImage]?.firstElementChild?.focus();
    });

    const refresh = async () => {
      listing?.abort();
      const controller = new AbortController();
      listing = controller;
      items = undefined;
      resetResults();
      setStatus("Loading images…");
      try {
        const url = "/.netlify/functions/cdn-media?folder=" + encodeURIComponent(folderSelect.value);
        const data = await requestJson(url, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        items = data.items || [];
        renderAssets();
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error.message);
      }
    };
    folderSelect.addEventListener("change", () => {
      closeTagEditor({ restoreFocus: false });
      tagFilter.value = "";
      refresh();
    });

    root.querySelector("[data-close]").addEventListener("click", handlers.handleClose);
    root.addEventListener("click", (event) => {
      if (event.target === root) handlers.handleClose();
    });

    fileInput.addEventListener("change", async () => {
      const files = Array.from(fileInput.files || []);
      if (!files.length || uploading || savingTags) return;
      closeTagEditor({ restoreFocus: false });

      uploading = true;
      listing?.abort();
      fileInput.disabled = folderSelect.disabled = true;
      const folder = folderSelect.value;
      let uploaded = 0;
      try {
        setStatus(`Uploading ${files.length} image${files.length === 1 ? "" : "s"}…`);
        for (const file of files) {
          await uploadAsset(file, folder);
          uploaded++;
        }
        await refresh();
      } catch (error) {
        await refresh();
        setStatus(`${uploaded} of ${files.length} uploaded. ${error.message}`);
      } finally {
        fileInput.value = "";
        uploading = false;
        fileInput.disabled = folderSelect.disabled = false;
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
    if (!documentsOnly) {
      refresh();
      loadTags();
    }
    root.querySelector("[data-close]").focus();

    return { root, style, trigger, cancelRequests: () => {
      listing?.abort();
      tagRequests.abort();
    } };
  };

  let dialog;

  const hideDialog = () => {
    dialog?.cancelRequests();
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
