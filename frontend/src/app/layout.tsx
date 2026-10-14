import './globals.css';
import { AppShell } from '../components/AppShell';
import { LocaleProvider } from '../components/LocaleProvider';
import { QueryProvider } from '../components/QueryProvider';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>
        <QueryProvider>
          <LocaleProvider>
            <AppShell>{children}</AppShell>
          </LocaleProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
