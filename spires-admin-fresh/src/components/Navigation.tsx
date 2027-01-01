// Navigation.tsx
import React, { useEffect, useRef } from 'react';
import { navigation } from '../utils/constants';

interface NavigationProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  open: boolean;
  onClose: () => void;
  isAdmin?: boolean;
}

const Navigation: React.FC<NavigationProps> = ({ activeTab, setActiveTab, open, onClose, isAdmin = false }) => {
  const groups = [
    { name: 'Operations', ids: ['dashboard','bookings','customers','follow-ups','booking-health','fleet','spires-share'] },
    { name: 'Finance', ids: ['account-trips','invoices','school-runs','school-invoices'] },
    { name: 'Insights and outreach', ids: ['reports','advertising','communications'] },
    { name: 'Settings', ids: ['company-places','link-bookings'] },
  ];
  const items = groups.flatMap(group => navigation
    .filter(item => group.ids.includes(item.id) && (!item.adminOnly || isAdmin))
    .sort((a,b) => group.ids.indexOf(a.id) - group.ids.indexOf(b.id))
    .map(item => ({ ...item, group: group.name })));
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const focusable = panel?.querySelectorAll<HTMLElement>('button');
    focusable?.[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key === 'Tab' && focusable?.length) {
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.querySelector<HTMLButtonElement>('.admin-menu-button')?.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <>
      <button type="button" className={`admin-nav-backdrop${open ? ' is-open' : ''}`} aria-label="Close navigation" onClick={onClose} />
      <nav id="office-navigation" ref={panelRef} className={`admin-sidebar${open ? ' is-open' : ''}`} aria-label="Main navigation">
        <div className="admin-sidebar-brand">
          <img src="/assets/spireslogo.svg" alt="Spires Taxis" className="admin-sidebar-logo" />
          <p className="admin-sidebar-subtitle">Operations desk</p>
        </div>
        <div className="admin-nav-content">
          {items.map((item, index) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <React.Fragment key={item.id}>
                {item.group !== items[index - 1]?.group ? <p className="admin-nav-quiet-label">{item.group}</p> : null}
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    onClose();
                  }}
                  className={`admin-nav-button${isActive ? ' active' : ''}${item.quiet ? ' is-quiet' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <Icon className="admin-nav-button__icon" aria-hidden="true" />
                  <span>{item.id === 'link-bookings' ? 'Link bookings' : item.name}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </nav>
    </>
  );
};

export default Navigation;
