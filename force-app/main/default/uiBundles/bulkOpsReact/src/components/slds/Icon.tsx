/** SLDS icons (inlined individually from @salesforce-ux/design-system so only used icons ship). */
import lock from '@salesforce-ux/design-system/assets/icons/utility/lock.svg?raw';
import info from '@salesforce-ux/design-system/assets/icons/utility/info.svg?raw';
import warning from '@salesforce-ux/design-system/assets/icons/utility/warning.svg?raw';
import success from '@salesforce-ux/design-system/assets/icons/utility/success.svg?raw';
import error from '@salesforce-ux/design-system/assets/icons/utility/error.svg?raw';
import close from '@salesforce-ux/design-system/assets/icons/utility/close.svg?raw';
import refresh from '@salesforce-ux/design-system/assets/icons/utility/refresh.svg?raw';
import pause from '@salesforce-ux/design-system/assets/icons/utility/pause.svg?raw';
import play from '@salesforce-ux/design-system/assets/icons/utility/play.svg?raw';
import download from '@salesforce-ux/design-system/assets/icons/utility/download.svg?raw';
import clock from '@salesforce-ux/design-system/assets/icons/utility/clock.svg?raw';
import table from '@salesforce-ux/design-system/assets/icons/utility/table.svg?raw';
import multi from '@salesforce-ux/design-system/assets/icons/utility/multi_select_checkbox.svg?raw';
import add from '@salesforce-ux/design-system/assets/icons/utility/add.svg?raw';
import levelDown from '@salesforce-ux/design-system/assets/icons/utility/level_down.svg?raw';
import ban from '@salesforce-ux/design-system/assets/icons/utility/ban.svg?raw';
import search from '@salesforce-ux/design-system/assets/icons/utility/search.svg?raw';
import list from '@salesforce-ux/design-system/assets/icons/utility/list.svg?raw';
import moneybag from '@salesforce-ux/design-system/assets/icons/utility/moneybag.svg?raw';
import chevronright from '@salesforce-ux/design-system/assets/icons/utility/chevronright.svg?raw';
import chevrondown from '@salesforce-ux/design-system/assets/icons/utility/chevrondown.svg?raw';
import sync from '@salesforce-ux/design-system/assets/icons/utility/sync.svg?raw';
import quotes from '@salesforce-ux/design-system/assets/icons/standard/quotes.svg?raw';
import dashboard from '@salesforce-ux/design-system/assets/icons/standard/dashboard.svg?raw';

const UTILITY: Record<string, string> = { lock, info, warning, success, error, close, refresh, pause, play, download, clock, table, multi, add, levelDown, ban, search, list, moneybag, chevronright, chevrondown, sync };
const STANDARD: Record<string, string> = { quotes, dashboard };
const inner = (svg: string) => svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const viewBox = (svg: string) => (svg.match(/viewBox="([^"]+)"/) || [])[1] || '0 0 520 520';

type Props = { name: string; category?: 'utility' | 'standard'; size?: 'xx-small' | 'x-small' | 'small' | 'medium'; variant?: 'default' | 'warning' | 'error' | 'success' | 'light' | 'inverse'; className?: string; title?: string };

export function Icon({ name, category = 'utility', size = 'x-small', variant = 'default', className = '', title }: Props) {
  const svg = (category === 'standard' ? STANDARD : UTILITY)[name];
  if (!svg) return null;
  const cls = category === 'standard'
    ? `slds-icon slds-icon_${size} slds-icon-standard-${name}`
    : `slds-icon slds-icon_${size} ${variant === 'default' ? 'slds-icon-text-default' : variant === 'inverse' ? '' : `slds-icon-text-${variant}`}`;
  const icon = <svg className={cls} viewBox={viewBox(svg)} aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} dangerouslySetInnerHTML={{ __html: (title ? `<title>${title}</title>` : '') + inner(svg) }} />;
  return category === 'standard'
    ? <span className={`slds-icon_container slds-icon-standard-${name} ${className}`}>{icon}</span>
    : <span className={`slds-icon_container ${className}`}>{icon}</span>;
}

export function ButtonIcon({ name, onClick, title, size = 'x-small' }: { name: string; onClick: () => void; title: string; size?: 'x-small' | 'small' }) {
  const svg = UTILITY[name];
  return (
    <button className="slds-button slds-button_icon slds-button_icon-border-filled" onClick={onClick} title={title}>
      <svg className={`slds-button__icon ${size === 'small' ? '' : 'slds-button__icon_small'}`} viewBox={viewBox(svg)} aria-hidden="true" dangerouslySetInnerHTML={{ __html: inner(svg) }} />
      <span className="slds-assistive-text">{title}</span>
    </button>
  );
}

export function ButtonIconInline({ name }: { name: string }) {
  const svg = UTILITY[name];
  return <svg className="slds-button__icon slds-button__icon_left" viewBox={viewBox(svg)} aria-hidden="true" dangerouslySetInnerHTML={{ __html: inner(svg) }} />;
}
