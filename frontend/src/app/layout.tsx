import { LocaleProvider } from '../components/LocaleProvider';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: 16 }}>
        <LocaleProvider>{children}</LocaleProvider>
      </body>
    </html>
  );
}
