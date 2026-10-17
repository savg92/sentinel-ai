import './globals.css';
import { AppShell } from '../components/AppShell';
import { LocaleProvider } from '../components/LocaleProvider';
import { QueryProvider } from '../components/QueryProvider';
import { ToastProvider } from '../components/Toast';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>
        <QueryProvider>
          <LocaleProvider>
            <ToastProvider>
              <AppShell>{children}</AppShell>
            </ToastProvider>
          </LocaleProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
