import { memo } from 'react';
import { AppHeader as AppHeaderBase } from './AppHeader';
import { TabStrip as TabStripBase } from './TabStrip';
import { SidebarContentPanel as SidebarContentPanelBase } from './SidebarContentPanel';
import { RightSidebar as RightSidebarBase } from './RightSidebar';
import { Footer as FooterBase } from './Footer';
import { EmptyDashboard as EmptyDashboardBase } from './EmptyDashboard';

/**
 * The shell re-renders on every dashboard state change — tab selection, an open
 * dropdown, agent loading, the panel switcher, a poll that did move data. These
 * six surfaces are the expensive part of that tree: a tab strip holding every
 * open tab, both sidebars, the footer and the empty-state dashboard.
 *
 * Memoising them means an unrelated state change no longer reconciles them.
 * That only holds while their props stay referentially stable, so App.tsx hands
 * them memoised callbacks; adding a fresh inline arrow at a call site silently
 * restores the old cost without failing anything.
 */
export const AppHeader = memo(AppHeaderBase);
export const TabStrip = memo(TabStripBase);
export const SidebarContentPanel = memo(SidebarContentPanelBase);
export const RightSidebar = memo(RightSidebarBase);
export const Footer = memo(FooterBase);
export const EmptyDashboard = memo(EmptyDashboardBase);
