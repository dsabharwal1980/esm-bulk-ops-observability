import { NavLink, Outlet } from 'react-router';
import { isEmbedded } from '@/lib/hostBridge';
import { ToastProvider } from '@/components/slds/Toast';
import { Icon } from '@/components/slds/Icon';

export default function AppLayout() {
  return (
    <ToastProvider>
      {!isEmbedded && (
        <div className="app-nav">
          <div className="slds-context-bar">
            <div className="slds-context-bar__primary">
              <div className="slds-context-bar__item slds-context-bar__dropdown-trigger slds-no-hover">
                <span className="slds-context-bar__icon-action"><Icon name="multi" size="small" /></span>
                <span className="slds-context-bar__label-action slds-context-bar__app-name"><span className="slds-truncate">Bulk Price Adjustment</span></span>
              </div>
            </div>
            <nav className="slds-context-bar__secondary" role="navigation">
              <ul className="slds-grid">
                <li className="slds-context-bar__item"><NavLink end to="/" className={({ isActive }) => `slds-context-bar__label-action ${isActive ? 'nav-on' : ''}`}><span className="slds-truncate">Enterprise Quote</span></NavLink></li>
                <li className="slds-context-bar__item"><NavLink to="/operations" className={({ isActive }) => `slds-context-bar__label-action ${isActive ? 'nav-on' : ''}`}><span className="slds-truncate">Bulk Operations</span></NavLink></li>
              </ul>
            </nav>
          </div>
        </div>
      )}
      <main className="app-main"><Outlet /></main>
    </ToastProvider>
  );
}
