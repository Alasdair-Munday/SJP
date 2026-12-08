const types = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const downloadPrefix = "downloads/";
export const maxDownloadBytes = 4 * 1024 * 1024;
export const documentType = (name) => Object.hasOwn(types, name.split(".").pop()) ? types[name.split(".").pop()] : undefined;
export const isDocumentName = (name) => typeof name === "string" &&
  name.length <= 150 && /^[a-z0-9][a-z0-9._-]*\.(pdf|docx)$/.test(name);

export const downloadHeaders = (name) => ({
  "content-type": documentType(name),
  "content-disposition": 'attachment; filename="' + name + '"',
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
});
