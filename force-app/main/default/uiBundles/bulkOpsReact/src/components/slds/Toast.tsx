import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

type Variant = 'success' | 'error' | 'info' | 'warning';
type T = { id: number; message: string; variant: Variant };
const Ctx = createContext<(message: string, variant?: Variant) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<T[]>([]);
  const push = useCallback((message: string, variant: Variant = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, message, variant }]);
    window.setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 6000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="slds-notify_container slds-is-fixed">
        {toasts.map(t => (
          <div key={t.id} className={`slds-notify slds-notify_toast slds-theme_${t.variant}`} role="status">
            <Icon name={t.variant === 'success' ? 'success' : t.variant === 'error' ? 'error' : t.variant === 'warning' ? 'warning' : 'info'} size="small" variant="inverse" className="slds-m-right_small slds-no-flex slds-align-top" />
            <div className="slds-notify__content"><h2 className="slds-text-heading_small">{t.message}</h2></div>
            <button className="slds-button slds-button_icon slds-button_icon-inverse slds-notify__close" onClick={() => setToasts(x => x.filter(y => y.id !== t.id))} title="Close">✕</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
