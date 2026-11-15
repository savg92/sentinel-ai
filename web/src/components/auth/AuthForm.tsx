"use client";

import * as React from "react";

import { baseUrl } from "../../api/baseUrl";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import ActivityIndicator from "@/components/indicators/activity-indicator";
import axios, { AxiosError } from "axios";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AuthContext } from "@/context/auth-context";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { LuExternalLink } from "react-icons/lu";
import { useDocDomain } from "@/hooks/use-doc-domain";
import { Card, CardContent } from "@/components/ui/card";
// SENTINEL: Sentinel MFA is a second step on this login form, never in Settings.
import SentinelMfaForm from "@/sentinel/frigate/SentinelMfaForm";
import { LocaleProvider } from "@/sentinel/components/LocaleProvider";
import { setAccessToken, tryFrigateSso } from "@/sentinel/lib/api";

interface UserAuthFormProps extends React.HTMLAttributes<HTMLDivElement> {}

type SentinelMfaChallenge = {
  token: string;
  secret?: string;
  otpauthUrl?: string;
};

/** Only same-origin absolute paths are accepted as a post-login target. */
function sentinelNext(): string | null {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  if (
    next.startsWith("/") &&
    !next.startsWith("//") &&
    // Never bounce back to the login page itself (would loop).
    !next.startsWith("/login")
  ) {
    return next;
  }
  return null;
}

export function UserAuthForm({ className, ...props }: UserAuthFormProps) {
  const { t } = useTranslation(["components/auth", "common"]);
  const { getLocaleDocUrl } = useDocDomain();
  const [isLoading, setIsLoading] = React.useState<boolean>(false);
  const { login } = React.useContext(AuthContext);
  // SENTINEL: set when the user arrived from a Sentinel page (?next=) or just
  // completed Frigate login and must still clear Sentinel's second factor.
  const [mfa, setMfa] = React.useState<SentinelMfaChallenge | null>(null);
  const [checkingSso, setCheckingSso] = React.useState(
    () => sentinelNext() !== null,
  );

  // need to use local fetcher because useSWR default fetcher is not set up in this context
  const fetcher = (path: string) => axios.get(path).then((res) => res.data);
  const { data } = useSWR("/auth/first_time_login", fetcher);
  const showFirstTimeLink = data?.admin_first_time_login === true;

  const formSchema = z.object({
    user: z.string().min(1, t("form.errors.usernameRequired")),
    password: z.string().min(1, t("form.errors.passwordRequired")),
  });

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "onChange",
    defaultValues: { user: "", password: "" },
  });

  // SENTINEL: a Sentinel page sent us here with ?next=. Reuse the existing
  // Frigate session (no password re-entry) and only show the MFA step when a
  // challenge is actually pending.
  React.useEffect(() => {
    if (sentinelNext() === null) return;
    let cancelled = false;
    (async () => {
      const sso = await tryFrigateSso();
      if (cancelled) return;
      setCheckingSso(false);
      if (sso?.accessToken) {
        setAccessToken(sso.accessToken);
        window.location.href = sentinelNext() ?? baseUrl;
        return;
      }
      if (sso?.mfaToken) {
        setMfa({
          token: sso.mfaToken,
          secret: sso.mfaSetupRequired ? sso.secret : undefined,
          otpauthUrl: sso.mfaSetupRequired ? sso.otpauthUrl : undefined,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onSubmit = async (values: z.infer<typeof formSchema>) => {
    setIsLoading(true);
    try {
      await axios.post(
        "/login",
        {
          user: values.user,
          password: values.password,
        },
        {
          headers: { "X-CSRF-TOKEN": 1 },
        },
      );
      const profileRes = await axios.get("/profile", { withCredentials: true });
      login({
        username: profileRes.data.username,
        role: profileRes.data.role || "viewer",
      });
      // SENTINEL: exchange the fresh Frigate session for a Sentinel token.
      // If the MFA policy requires a code, stop here and render that step.
      const sso = await tryFrigateSso();
      if (sso?.mfaToken) {
        setMfa({
          token: sso.mfaToken,
          secret: sso.mfaSetupRequired ? sso.secret : undefined,
          otpauthUrl: sso.mfaSetupRequired ? sso.otpauthUrl : undefined,
        });
        setIsLoading(false);
        return;
      }
      if (sso?.accessToken) setAccessToken(sso.accessToken);
      window.location.href = sentinelNext() ?? baseUrl;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const err = error as AxiosError;
        if (err.response?.status === 429) {
          toast.error(t("form.errors.rateLimit"), {
            position: "top-center",
          });
        } else if (err.response?.status === 401) {
          toast.error(t("form.errors.loginFailed"), {
            position: "top-center",
          });
        } else {
          toast.error(t("form.errors.unknownError"), {
            position: "top-center",
          });
        }
      } else {
        toast.error(t("form.errors.webUnknownError"), {
          position: "top-center",
        });
      }

      setIsLoading(false);
    }
  };

  // SENTINEL: returning from a Sentinel page — show a spinner while the
  // existing Frigate session is exchanged, then only the MFA step if pending.
  if (checkingSso) {
    return (
      <div className={cn("flex justify-center py-8", className)} {...props}>
        <ActivityIndicator />
      </div>
    );
  }

  if (mfa) {
    return (
      <div className={cn("grid gap-6", className)} {...props}>
        <LocaleProvider>
          <SentinelMfaForm
            mfaToken={mfa.token}
            secret={mfa.secret}
            otpauthUrl={mfa.otpauthUrl}
            onSuccess={() => {
              window.location.href = sentinelNext() ?? baseUrl;
            }}
          />
        </LocaleProvider>
        <Toaster />
      </div>
    );
  }

  return (
    <div className={cn("grid gap-6", className)} {...props}>
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <FormField
            name="user"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("form.user")}</FormLabel>
                <FormControl>
                  <Input
                    className="w-full border border-input bg-background p-2 hover:bg-accent hover:text-accent-foreground dark:[color-scheme:dark]"
                    autoFocus
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck="false"
                    {...field}
                  />
                </FormControl>
              </FormItem>
            )}
          />
          <FormField
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("form.password")}</FormLabel>
                <FormControl>
                  <Input
                    className="w-full border border-input bg-background p-2 hover:bg-accent hover:text-accent-foreground dark:[color-scheme:dark]"
                    type="password"
                    {...field}
                  />
                </FormControl>
              </FormItem>
            )}
          />
          <div className="flex flex-row gap-2 pt-5">
            <Button
              variant="select"
              disabled={isLoading}
              className="flex flex-1"
              aria-label={t("form.login")}
            >
              {isLoading && <ActivityIndicator className="mr-2 h-4 w-4" />}
              {t("form.login")}
            </Button>
          </div>
        </form>
      </Form>
      {showFirstTimeLink && (
        <Card className="mt-4 p-4 text-center text-sm">
          <CardContent className="p-2">
            <p className="mb-2 text-primary-variant">
              {t("form.firstTimeLogin")}
            </p>
            <a
              href={getLocaleDocUrl("configuration/authentication#onboarding")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center text-primary"
            >
              {t("readTheDocumentation", { ns: "common" })}
              <LuExternalLink className="ml-2 size-3" />
            </a>
          </CardContent>
        </Card>
      )}
      <Toaster />
    </div>
  );
}
