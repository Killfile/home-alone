// ============================================================================
// admin.js — frontend controller for admin dashboard.
// ============================================================================

const API_ADMIN = "/api/admin";

let currentEditingFile = null;

const $ = (id) => document.getElementById(id);

async function apiRequest(path, options = {}) {
  const token = localStorage.getItem("auth_token");
  const headers = options.headers || {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  options.headers = headers;

  const res = await fetch(`${API_ADMIN}${path}`, options);
  if (res.status === 401) {
    logout();
    throw new Error("Session expired or unauthorized");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg = data.error || `Request failed (${res.status})`;
    if (data.details && Array.isArray(data.details)) {
      msg += "\n" + data.details.join("\n");
    }
    throw new Error(msg);
  }
  return data;
}

async function init() {
  const token = localStorage.getItem("auth_token");
  if (!token) {
    showLogin();
    return;
  }

  try {
    const res = await apiRequest("/check");
    if (res.authenticated) {
      showDashboard(res.username);
      loadFiles();
    } else {
      showLogin();
    }
  } catch (err) {
    showLogin();
  }
}

function showLogin() {
  $("login-container").style.display = "block";
  $("admin-dashboard").style.display = "none";
  $("editor-modal").style.display = "none";
  $("logout-btn").style.display = "none";
  $("user-display").textContent = "";
}

function showDashboard(username) {
  $("login-container").style.display = "none";
  $("admin-dashboard").style.display = "block";
  $("editor-modal").style.display = "none";
  $("logout-btn").style.display = "inline-block";
  $("user-display").innerHTML = `Signed in as <b>${esc(username)}</b>`;
}

function logout() {
  localStorage.removeItem("auth_token");
  fetch(`${API_ADMIN}/logout`, { method: "POST" }).catch(() => {});
  showLogin();
}

// Login form submit
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = $("username").value;
  const password = $("password").value;
  const errBox = $("login-error");
  errBox.style.display = "none";

  try {
    const res = await fetch(`${API_ADMIN}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Login failed");
    }
    localStorage.setItem("auth_token", data.token);
    showDashboard(data.username);
    loadFiles();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = "block";
  }
});

$("logout-btn").addEventListener("click", logout);
$("refresh-files").addEventListener("click", loadFiles);

// Load files list
async function loadFiles() {
  const tbody = $("files-tbody");
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-faint);">Loading files...</td></tr>';
  
  try {
    const data = await apiRequest("/files");
    $("file-count").textContent = data.files.length;
    if (!data.files.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-faint);">No files found in data/locations.</td></tr>';
      return;
    }

    tbody.innerHTML = data.files.map((f) => {
      const badge = f.valid
        ? '<span class="badge success">VALID</span>'
        : `<span class="badge error" title="${esc(f.parseError || "Schema validation failed")}">INVALID</span>`;
      const dateStr = new Date(f.mtime).toLocaleString();
      const sizeKB = (f.size / 1024).toFixed(1) + " KB";

      return (
        `<tr>` +
        `<td><code style="color:var(--text);">${esc(f.filename)}</code></td>` +
        `<td>${badge}</td>` +
        `<td style="font-family:var(--mono); font-size:12px;">${sizeKB}</td>` +
        `<td style="font-family:var(--mono); font-size:12px; color:var(--text-dim);">${dateStr}</td>` +
        `<td style="text-align:right;">` +
        `<button class="btn" style="padding:4px 10px; font-size:12px; margin-right:6px;" onclick="editFile('${esc(f.filename)}')">Edit</button>` +
        `<button class="btn btn-danger" style="padding:4px 10px; font-size:12px;" onclick="deleteFile('${esc(f.filename)}')">Delete</button>` +
        `</td>` +
        `</tr>`
      );
    }).join("");
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--bad);">Error loading files: ${esc(err.message)}</td></tr>`;
  }
}

// Upload form submit
$("upload-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fileInput = $("yaml-file");
  if (!fileInput.files.length) return;

  const file = fileInput.files[0];
  const formData = new FormData();
  formData.append("file", file);

  const alertHost = $("admin-alert");
  alertHost.style.display = "none";

  try {
    const res = await fetch(`${API_ADMIN}/files`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${localStorage.getItem("auth_token")}`,
      },
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) {
      let msg = data.error || "Upload failed";
      if (data.details) msg += "\n" + data.details.join("\n");
      throw new Error(msg);
    }

    alertHost.className = "success-box";
    alertHost.textContent = `Successfully uploaded and validated ${data.filename}!`;
    alertHost.style.display = "block";
    fileInput.value = "";
    loadFiles();
  } catch (err) {
    alertHost.className = "error-box";
    alertHost.textContent = err.message;
    alertHost.style.display = "block";
  }
});

// Edit file
window.editFile = async function(filename) {
  currentEditingFile = filename;
  const alertHost = $("editor-alert");
  alertHost.style.display = "none";
  
  try {
    const res = await fetch(`${API_ADMIN}/files/${encodeURIComponent(filename)}`, {
      headers: { "Authorization": `Bearer ${localStorage.getItem("auth_token")}` },
    });
    if (!res.ok) throw new Error("Failed to load file content");
    const content = await res.text();

    $("editor-title").textContent = `Editing: ${filename}`;
    $("file-editor-content").value = content;
    $("admin-dashboard").style.display = "none";
    $("editor-modal").style.display = "block";
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    alert(err.message);
  }
};

$("cancel-edit-btn").addEventListener("click", () => {
  currentEditingFile = null;
  $("editor-modal").style.display = "none";
  $("admin-dashboard").style.display = "block";
});

$("save-file-btn").addEventListener("click", async () => {
  if (!currentEditingFile) return;
  const content = $("file-editor-content").value;
  const alertHost = $("editor-alert");
  alertHost.style.display = "none";

  try {
    const res = await fetch(`${API_ADMIN}/files/${encodeURIComponent(currentEditingFile)}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${localStorage.getItem("auth_token")}`,
      },
      body: JSON.stringify({ content }),
    });
    const data = await res.json();
    if (!res.ok) {
      let msg = data.error || "Update failed";
      if (data.details) msg += "\n" + data.details.join("\n");
      throw new Error(msg);
    }

    alertHost.className = "success-box";
    alertHost.textContent = `Successfully saved and validated ${currentEditingFile}!`;
    alertHost.style.display = "block";
    loadFiles();
    setTimeout(() => {
      $("editor-modal").style.display = "none";
      $("admin-dashboard").style.display = "block";
    }, 1200);
  } catch (err) {
    alertHost.className = "error-box";
    alertHost.textContent = err.message;
    alertHost.style.display = "block";
  }
});

// Delete file
window.deleteFile = async function(filename) {
  if (!confirm(`Are you sure you want to delete ${filename}? This action cannot be undone.`)) {
    return;
  }

  const alertHost = $("admin-alert");
  alertHost.style.display = "none";

  try {
    const data = await apiRequest(`/files/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    });
    alertHost.className = "success-box";
    alertHost.textContent = `Successfully deleted ${filename}.`;
    alertHost.style.display = "block";
    loadFiles();
  } catch (err) {
    alertHost.className = "error-box";
    alertHost.textContent = err.message;
    alertHost.style.display = "block";
  }
};

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

init();
