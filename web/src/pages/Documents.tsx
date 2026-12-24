import { useState } from "react";
import type { Level, Me, DocumentItem } from "../api";
import type { Report } from "../App";
import { api } from "../api";
import { useData } from "../useList";

export function Documents({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [documents, reload] = useData<DocumentItem[]>("/documents", report);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [department, setDepartment] = useState(me.department === "*" ? "*" : me.department);
  const [floor, setFloor] = useState(me.floor === "*" ? "*" : me.floor);
  const [documentType, setDocumentType] = useState("general");
  const [file, setFile] = useState<File>();
  const [query, setQuery] = useState("");

  const departments = [...new Set((levels ?? []).flatMap((level) => level.departments.map((d) => d.key)))].sort();
  const filtered = (documents ?? []).filter((item) => !query || `${item.name} ${item.department} ${item.floor} ${item.documentType} ${item.uploadedBy}`.toLowerCase().includes(query.toLowerCase()));

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy(true); setMessage("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("department", department);
      form.append("floor", floor);
      form.append("documentType", documentType);
      const response = await fetch("/api/documents", { method: "POST", headers: { "x-office": "1" }, body: form });
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "Upload failed");
      setFile(undefined); setMessage("Document uploaded successfully.");
      (event.currentTarget as HTMLFormElement).reset();
      void reload();
    } catch (error) { report(error); } finally { setBusy(false); }
  }

  return <div className="documents-layout">
    <section className="card">
      <div className="card-head"><div><h3>Documents &amp; files</h3><small className="muted">{documents?.length ?? 0} files available in your scope</small></div></div>
      <input type="search" placeholder="Search documents…" value={query} onChange={(e) => setQuery(e.target.value)} />
      {filtered.length ? <div className="table"><table><thead><tr><th>Document</th><th>Department</th><th>Level</th><th>Type</th><th>Uploaded by</th><th>Download</th></tr></thead><tbody>
        {filtered.map((item) => <tr key={item.id}><td><strong>{item.name}</strong><small>{Math.ceil(item.size / 1024)} KB</small></td><td>{item.department}</td><td>{item.floor}</td><td>{item.documentType}</td><td>{item.uploadedBy}</td><td><a className="button" href={`/api/documents/${item.id}/download`}>Download</a></td></tr>)}
      </tbody></table></div> : <p className="report-empty">No documents found.</p>}
    </section>
    <section className="card">
      <div className="card-head"><h3>Upload document</h3></div>
      <form className="document-upload" onSubmit={upload}>
        <label>File<input type="file" required onChange={(e) => setFile(e.target.files?.[0])} /></label>
        <label>Department<select value={department} onChange={(e) => setDepartment(e.target.value)} disabled={me.role === "staff" && me.department !== "*"}><option value="*">All departments</option>{departments.map((d) => <option key={d}>{d}</option>)}</select></label>
        <label>Level<select value={floor} onChange={(e) => setFloor(e.target.value)} disabled={me.floor !== "*"}><option value="*">All levels</option>{(levels ?? []).map((level) => <option key={level.code} value={level.code}>{level.name}</option>)}</select></label>
        <label>Document type<select value={documentType} onChange={(e) => setDocumentType(e.target.value)}><option>general</option><option>invoice</option><option>purchase-order</option><option>contract</option><option>report</option><option>meeting-notes</option></select></label>
        <button className="primary" disabled={busy || !file}>{busy ? "Uploading…" : "Upload document"}</button>
      </form>
      {message && <p className="ok-text">{message}</p>}
      <p className="hint">Files are stored by the office server and linked to department and level metadata. Staff can see their own files and files in their department; approvers see their department and level scope.</p>
    </section>
  </div>;
}
