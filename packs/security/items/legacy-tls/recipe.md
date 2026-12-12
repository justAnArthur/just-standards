## Done when
The check passes on the production domain: a handshake that offers only TLS 1.0, or only TLS 1.1, is refused, while TLS 1.2 and 1.3 still work.

## Make what is missing
Raise the minimum TLS version where the certificate is served: the CDN, the platform or the proxy. Keep TLS 1.2 and 1.3 on; nothing else changes for visitors.

## Stacks
- **Cloudflare:** SSL/TLS → Edge Certificates → Minimum TLS Version: 1.2 (its default is 1.0).
- **Vercel, Netlify, GitHub Pages:** already TLS 1.2+; a failure here means another layer (a CDN in front) serves the certificate.
- **Traefik / Dokploy:** a `tls.options` with `minVersion: VersionTLS12`, set as the `default` option or on every router.
- **nginx:** `ssl_protocols TLSv1.2 TLSv1.3;` in every `server` block that listens on 443 (and the `http` block).
- **AWS CloudFront / ALB:** a security policy of `TLSv1.2_2021` or newer.

## Hand off only when
The CDN or load balancer is managed outside the repo and the worker has no access: give the exact setting.

## Owning layer
- **infra:** the CDN, platform or proxy that terminates TLS. The app's code has no part in it.

## Forbidden shortcuts
- Blocking the checker's address or user agent instead of the protocol.
- Raising the minimum on one host (www) while the twin or another hostname on the same certificate still accepts 1.0.

## Don't
- Don't drop TLS 1.2: TLS 1.3 alone still locks out some current clients.
