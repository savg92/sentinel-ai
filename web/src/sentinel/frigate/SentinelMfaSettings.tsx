import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useLocale } from '../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Label } from '../components/ui/label';
import { Switch } from '../components/ui/switch';

/**
 * System-wide MFA policy, mounted beside Frigate's auth config on
 * Settings → System → Authentication. With it off, login/SSO skip both MFA
 * verification and enrollment.
 */
export default function SentinelMfaSettings() {
  const { tr } = useLocale();
  const [enforce, setEnforce] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api('/auth/mfa/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.enforce === 'boolean') setEnforce(d.enforce);
      })
      .catch(() => null);
  }, []);

  async function flip(next: boolean) {
    setBusy(true);
    setMsg('');
    try {
      const res = await api('/auth/mfa/config', {
        method: 'PUT',
        body: JSON.stringify({ enforce: next }),
      });
      if (!res.ok) {
        setMsg(`failed (${res.status})`);
        return;
      }
      const body = (await res.json()) as { enforce?: boolean };
      setEnforce(typeof body.enforce === 'boolean' ? body.enforce : next);
      setMsg(tr('mfa.policySaved'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-5" /> {tr('mfa.policyTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{tr('mfa.policyDesc')}</p>
        <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
          <div className="space-y-1">
            <Label htmlFor="sentinel-mfa-policy">{tr('mfa.policyLabel')}</Label>
            <p className="text-xs text-muted-foreground">
              {enforce === null
                ? '…'
                : enforce
                  ? tr('mfa.policyOn')
                  : tr('mfa.policyOff')}
            </p>
          </div>
          <Switch
            id="sentinel-mfa-policy"
            checked={enforce === true}
            disabled={enforce === null || busy}
            onCheckedChange={flip}
          />
        </div>
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </CardContent>
    </Card>
  );
}
