(() => {
  const endpoint = "/.netlify/functions/download-manager";
  const accepted = ".pdf,.docx";

  async function request(url = endpoint, options = {}) {
    let token;
    try {
      token = JSON.parse(localStorage.getItem("decap-cms-user"))?.token ??
        JSON.parse(localStorage.getItem("netlify-cms-user"))?.token;
    } catch {
      throw new Error("Sign out of the Content Manager and sign in again.");
    }
    if (!token) throw new Error("Sign in to the Content Manager to manage downloads.");
    const response = await fetch(url, { ...options, headers: { Authorization: "Bearer " + token } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The request failed. Try again.");
    return data;
  }

  function button(label, action) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.addEventListener("click", action);
    return element;
  }

  window.SJPDownloads = function createDownloads({ onSelect }) {
    const panel = document.createElement("section");
    panel.className = "sjp-downloads";
    panel.innerHTML = '<p>Upload public PDFs and Word documents up to 4 MB. Replace a file to keep the same link.</p>' +
      '<div class="sjp-downloads__tools">' +
      '<label>Upload a new file <input type="file" data-upload accept=".pdf,.docx"></label>' +
      '<label>Search downloads <input type="search" data-search></label>' +
      '</div><p role="status" data-status></p><ul data-files></ul>';
    const upload = panel.querySelector("[data-upload]");
    const search = panel.querySelector("[data-search]");
    const status = panel.querySelector("[data-status]");
    const list = panel.querySelector("[data-files]");
    let files;
    let busy = false;

    function render() {
      list.replaceChildren();
      if (!files) return;
      const query = search.value.trim().toLowerCase();
      const matching = files.filter(({ name }) => name.toLowerCase().includes(query));
      for (const file of matching) {
        const row = document.createElement("li");
        const label = document.createElement("a");
        label.href = file.path;
        label.textContent = file.name;
        const actions = document.createElement("div");
        const replaceInput = document.createElement("input");
        replaceInput.type = "file";
        replaceInput.accept = "." + file.name.split(".").pop();
        replaceInput.hidden = true;
        replaceInput.addEventListener("change", () => {
          const replacement = replaceInput.files[0];
          if (replacement && confirm("Replace " + file.name + "? The new version will use the same link.")) {
            save(replacement, file);
          }
          replaceInput.value = "";
        });
        if (onSelect) actions.append(button("Use file", () => onSelect(file.path)));
        actions.append(
          button("Copy link", async () => {
            const link = new URL(file.path, "https://stjohnspark.org").href;
            try {
              await navigator.clipboard.writeText(link);
              status.textContent = "Copied the link to " + file.name + ".";
            } catch {
              prompt("Copy this link", link);
            }
          }),
          button("Replace", () => replaceInput.click()),
          button("Remove", () => {
            if (confirm("Remove " + file.name + "? Existing links to it will stop working.")) {
              perform(async () => {
                await request(endpoint + "?name=" + encodeURIComponent(file.name), { method: "DELETE" });
                files = files.filter(({ name }) => name !== file.name);
                status.textContent = "Removed " + file.name + ".";
              });
            }
          }),
          replaceInput,
        );
        row.append(label, actions);
        list.append(row);
      }
      if (!matching.length) {
        const empty = document.createElement("li");
        empty.textContent = query ? "No matching downloads." : "No downloads uploaded yet.";
        list.append(empty);
      }
    }

    async function perform(action) {
      if (busy) return;
      busy = upload.disabled = list.inert = true;
      try {
        await action();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        render();
        busy = upload.disabled = list.inert = false;
      }
    }

    async function refresh() {
      files = (await request()).items;
    }

    function save(file, replacement) {
      perform(async () => {
        if (!accepted.split(",").includes("." + file.name.split(".").pop().toLowerCase())) {
          throw new Error("Choose a PDF or Word (.docx) document.");
        }
        if (!file.size || file.size > 4 * 1024 * 1024) throw new Error("Choose a file between 1 byte and 4 MB.");
        status.textContent = replacement ? "Replacing file…" : "Uploading file…";
        const body = new FormData();
        body.append("file", file);
        if (replacement) {
          body.append("name", replacement.name);
          body.append("etag", replacement.etag);
        }
        const { path } = await request(endpoint, { method: "POST", body });
        search.value = "";
        status.textContent = (replacement ? "Replaced " : "Uploaded ") + path.split("/").pop() + ".";
        await refresh();
      });
    }

    upload.addEventListener("change", () => {
      if (upload.files[0]) save(upload.files[0]);
      upload.value = "";
    });
    search.addEventListener("input", render);
    return {
      panel,
      load: () => perform(async () => {
        status.textContent = "Loading downloads…";
        await refresh();
        status.textContent = "";
      }),
    };
  };
})();
