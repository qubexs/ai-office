import { useState, type FormEvent } from "react";
import { api, type Me, type PurchaseOrder } from "../api";
import type { Report } from "../App";
import { useList } from "../useList";

export function PurchaseOrders({ me, report }: { me: Me; report: Report }) {
  const [orders, load] = useList<PurchaseOrder>("/purchase-orders", report);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await api("/purchase-orders", Object.fromEntries(new FormData(form)));
      form.reset();
      void load();
    } catch (e) {
      report(e);
    }
  }

  const orderList = orders ?? [];
  const totalPages = Math.max(1, Math.ceil(orderList.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const pagedOrders = orderList.slice(startIndex, startIndex + pageSize);

  return (
    <div className={me.role === "admin" ? "columns form-list" : ""}>
      {me.role === "admin" && (
        <form className="card" onSubmit={add}>
          <h3>Add purchase order</h3>
          <label>PO number<input name="po" required /></label>
          <label>Vendor<input name="vendor" required /></label>
          <label>Amount (RM)<input name="amount" type="number" step="0.01" min="0.01" required /></label>
          <button type="submit" className="primary">Add purchase order</button>
        </form>
      )}
      <div className="card table" style={{ padding: "16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h3>Purchase orders</h3>
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} style={{ width: "auto" }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>
        {pagedOrders.length ? (
          <>
            <table>
              <thead><tr><th>PO</th><th>Vendor</th><th>Amount (RM)</th></tr></thead>
              <tbody>{pagedOrders.map((o) => <tr key={o.po}><td>{o.po}</td><td>{o.vendor}</td><td>{o.amount}</td></tr>)}</tbody>
            </table>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
              <span className="muted">
                Showing {startIndex + 1}–{Math.min(startIndex + pageSize, orderList.length)} of {orderList.length} orders
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>« Previous</button>
                <span className="muted" style={{ padding: "0 6px" }}>Page {safePage} of {totalPages}</span>
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next »</button>
              </div>
            </div>
          </>
        ) : <p className="report-empty">No purchase orders found.</p>}
      </div>
    </div>
  );
}
