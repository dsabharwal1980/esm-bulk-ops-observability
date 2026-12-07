import type { RouteObject } from 'react-router';
import AppLayout from '@/appLayout';
import QuoteWorkspace from './features/QuoteWorkspace';
import Dashboard from './features/Dashboard';
import NotFound from './pages/NotFound';

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <QuoteWorkspace />, handle: { showInNavigation: true, label: 'Enterprise Quote' } },
      { path: 'operations', element: <Dashboard />, handle: { showInNavigation: true, label: 'Bulk Operations' } },
      { path: '*', element: <NotFound /> },
    ],
  },
];
