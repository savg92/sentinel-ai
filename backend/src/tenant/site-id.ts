import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { siteForbidden, TenantContext } from './tenant.module';

/** Resolves the request's tenant site (06-api-spec §1.0 X-Site-ID context). */
export const SiteId = createParamDecorator((_, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<{ tenant?: TenantContext }>();
  if (!req.tenant) siteForbidden();
  return (req.tenant as TenantContext).siteId;
});
