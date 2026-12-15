import type { FormEvent } from "react";
import { api, type Me, type PurchaseOrder } from "../api";
import type { Report } from "../App";
import { useList } from "../useList";

export function PurchaseOrders({ me, report }: { me: Me; report: Report }) {
  const [orders, load] = useList<PurchaseOrder>("/purchase-orders", report);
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
      <div className="card table">
        <table>
          <thead><tr><th>PO</th><th>Vendor</th><th>Amount (RM)</th></tr></thead>
          <tbody>{orders?.map((o) => <tr key={o.po}><td>{o.po}</td><td>{o.vendor}</td><td>{o.amount}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
