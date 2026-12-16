import { canAccessPage } from '../services/pageAccess';
import { useId, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { version as appVersion } from '../../../package.json';
import "../styles/Sidebar.css";

const navigation = [
  { label: "Dispensing", path: "/dispense", icon: "fa-prescription-bottle-medical", dispensingOnly: true },
  { label: "Dashboard", path: "/dashboard", icon: "fa-table-cells-large" },
  { label: "Medicines", path: "/medicines", icon: "fa-pills" },
  { label: "Reference Library", path: "/reference-library", icon: "fa-book-medical" },
  { label: "Inventory", icon: "fa-boxes-stacked", children: [["Stock Management", "/stock-management"], ["Expiry Alerts", "/expiry-alerts"], ["Suppliers", "/suppliers"], ["Purchase Orders", "/purchase-orders"], ["Transfers", "/transfers"]] },
  { label: "Orders", path: "/orders", icon: "fa-cart-shopping" },
  { label: "Messages", path: "/messages", icon: "fa-message", unavailable: true },
  { label: "Offers & updates", path: "/offers", icon: "fa-gift" },
  { label: "User Management", path: "/users", icon: "fa-users-gear", superadminOnly: true },
  { label: "Settings", path: "/settings", icon: "fa-gear" },
];

function Sidebar({ isOpen, profile }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [messageTooltipOpen, setMessageTooltipOpen] = useState(false);
  const messageTooltipId = useId();
  return <aside className={`sidebar ${isOpen ? "sidebar-open" : ""}`}>
    <Link className="sidebar-brand" to={profile?.role === "pharmacist" ? "/dispense" : "/dashboard"} aria-label="Pre-clinic home"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><strong>Pre-clinic</strong></Link>
    <nav className="sidebar-nav">{navigation.filter((item) => (profile?.role !== "pharmacist" || (item.path && canAccessPage(profile.role, item.path))) && (!item.superadminOnly || profile?.role === "superadmin") && (!item.dispensingOnly || ["pharmacist", "admin", "superadmin"].includes(profile?.role))).map((item) => {
      const active = item.path === location.pathname;
      if (item.unavailable) return <div key={item.label} className="sidebar-unavailable" onMouseEnter={() => setMessageTooltipOpen(true)} onMouseLeave={() => setMessageTooltipOpen(false)}>
        <button type="button" className="sidebar-button" aria-disabled="true" aria-describedby={messageTooltipOpen ? messageTooltipId : undefined} onClick={() => setMessageTooltipOpen(true)} onFocus={() => setMessageTooltipOpen(true)} onBlur={() => setMessageTooltipOpen(false)} onKeyDown={event => { if (event.key === 'Escape') setMessageTooltipOpen(false); }}><span><i className={`fa-solid ${item.icon}`} aria-hidden="true" />{item.label}</span></button>
        {messageTooltipOpen && <span id={messageTooltipId} role="tooltip" className="sidebar-unavailable-tooltip">This feature is not available yet</span>}
      </div>;
      if (item.children) return <div key={item.label}><button type="button" className={`sidebar-button ${inventoryOpen ? "expanded" : ""}`} onClick={() => setInventoryOpen((open) => !open)}><span><i className={`fa-solid ${item.icon}`} />{item.label}</span><i className={`fa-solid fa-chevron-${inventoryOpen ? "down" : "right"} sidebar-chevron`} /></button>{inventoryOpen && <div className="submenu">{item.children.map(([label, path]) => <button type="button" key={path} onClick={() => navigate(path)}>{label}</button>)}</div>}</div>;
      return <button type="button" key={item.label} className={`sidebar-button ${active ? "active" : ""}`} onClick={() => navigate(item.path)}><span><i className={`fa-solid ${item.icon}`} />{item.label}</span></button>;
    })}</nav>
    <small className="sidebar-version">Version {appVersion}</small>
    {/* <div className="upgrade-card"><button type="button" className="upgrade-close" aria-label="Dismiss upgrade card">×</button><span className="upgrade-logo"><i /><i /><i /></span><strong>Upgrade To Pro</strong><p>Check 1 min video and begin use Pre-clinic like a pro</p><button type="button" className="upgrade-play" aria-label="Watch upgrade video"><i className="fa-solid fa-play" /></button></div> */}
  </aside>;
}
export default Sidebar;
