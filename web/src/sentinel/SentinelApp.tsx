import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { getAccessToken } from './lib/api';
import { QueryProvider } from './components/QueryProvider';
import { LocaleProvider } from './components/LocaleProvider';
import { ToastProvider } from './components/Toast';
import { AppShell } from './components/AppShell';

import Login from './pages/Login';
import Mfa from './pages/Mfa';
import Dashboard from './pages/Dashboard';
import Cameras from './pages/Cameras';
import CameraDetail from './pages/CameraDetail';
import Watch from './pages/Watch';
import WatchDetail from './pages/WatchDetail';
import Zones from './pages/Zones';
import Rules from './pages/Rules';
import Events from './pages/Events';
import EventDetail from './pages/EventDetail';
import Faces from './pages/Faces';
import FaceDetail from './pages/FaceDetail';
import FaceReview from './pages/FaceReview';
import Channels from './pages/Channels';
import Analytics from './pages/Analytics';
import Users from './pages/Users';
import Audit from './pages/Audit';

function RequireAuth() {
  if (!getAccessToken()) return <Navigate to="/sentinel/login" replace />;
  return <Outlet />;
}

function Shell() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

/** Sentinel AI application, mounted at /sentinel/* inside the Frigate SPA. */
export default function SentinelApp() {
  return (
    <QueryProvider>
      <LocaleProvider>
        <ToastProvider>
          <Routes>
            <Route path="login" element={<Login />} />
            <Route path="mfa" element={<Mfa />} />
            <Route element={<RequireAuth />}>
              <Route element={<Shell />}>
                <Route index element={<Dashboard />} />
                <Route path="cameras" element={<Cameras />} />
                <Route path="cameras/:id" element={<CameraDetail />} />
                <Route path="watch" element={<Watch />} />
                <Route path="watch/:id" element={<WatchDetail />} />
                <Route path="zones" element={<Zones />} />
                <Route path="rules" element={<Rules />} />
                <Route path="events" element={<Events />} />
                <Route path="events/:id" element={<EventDetail />} />
                <Route path="faces" element={<Faces />} />
                <Route path="faces/review" element={<FaceReview />} />
                <Route path="faces/:id" element={<FaceDetail />} />
                <Route path="channels" element={<Channels />} />
                <Route path="analytics" element={<Analytics />} />
                <Route path="users" element={<Users />} />
                <Route path="audit" element={<Audit />} />
                <Route path="*" element={<Navigate to="/sentinel" replace />} />
              </Route>
            </Route>
          </Routes>
        </ToastProvider>
      </LocaleProvider>
    </QueryProvider>
  );
}
