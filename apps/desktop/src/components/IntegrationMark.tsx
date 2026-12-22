// Settings > Integrations. Ids are the API provider slugs; the server list
// (GET /api/integrations) supplies connected/configured state per provider.
export interface IntegrationDef {
  provider: string;
  name: string;
  hint: string;
  sync: boolean;
}
export const INTEGRATION_DEFS: IntegrationDef[] = [
  { provider: 'google-calendar', name: 'Google Calendar', hint: 'Events into your day', sync: true },
  { provider: 'jira', name: 'Jira', hint: 'Tickets assigned to you', sync: true },
  { provider: 'slack', name: 'Slack', hint: '/yoloday in Slack adds tasks', sync: false },
  { provider: 'notion', name: 'Notion', hint: 'Database pages with a due date', sync: true },
  { provider: 'confluence', name: 'Confluence', hint: 'Tasks & mentions that need you', sync: true },
  { provider: 'github', name: 'GitHub', hint: 'PRs that need you', sync: true },
  { provider: 'gitlab', name: 'GitLab', hint: 'MRs that need you', sync: true },
  { provider: 'outlook', name: 'Outlook', hint: 'Events & flagged emails', sync: true },
];

export function IntegrationMark({ def, size = 42 }: { def: IntegrationDef; size?: number }) {
  const glyph = (() => {
    switch (def.provider) {
      case 'google-calendar':
        // White calendar page, blue header, red/yellow binder rings,
        // blue "31" and a green corner fold (Google's four colours).
        return (
          <>
            <rect x="2" y="3" width="20" height="19" rx="3" fill="#FFFFFF" />
            <path d="M2 6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v3H2Z" fill="#4285F4" />
            <rect x="6.4" y="1.4" width="2.2" height="4.4" rx="1.1" fill="#EA4335" />
            <rect x="15.4" y="1.4" width="2.2" height="4.4" rx="1.1" fill="#FBBC04" />
            <text x="11.2" y="19.6" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#4285F4">31</text>
            <path d="M16.8 22 22 16.8v2.2a3 3 0 0 1-3 3Z" fill="#34A853" />
          </>
        );
      case 'jira':
        // Layered blue chevrons forming the Jira diamond.
        return (
          <>
            <path d="M12 2.2 18 8.2h-2.8L12 5 8.8 8.2H6Z" fill="#4C9AFF" />
            <path d="M4.4 9.8h2.9L12 14.5l4.7-4.7h2.9L12 17.2Z" fill="#2684FF" />
            <path d="M8 18.2h2.2L12 20l1.8-1.8H16L12 22.2Z" fill="#0065FF" />
          </>
        );
      case 'slack': {
        // Four-colour pinwheel: a lozenge + dot per colour, rotated.
        const arm = (color: string, rotate: number) => (
          <g key={color} transform={`rotate(${rotate} 12 12)`} fill={color}>
            <rect x="6.6" y="2.4" width="4.4" height="7.6" rx="2.2" />
            <circle cx="14.4" cy="4.4" r="2.1" />
          </g>
        );
        return (
          <>
            {arm('#36C5F0', 0)}
            {arm('#2EB67D', 90)}
            {arm('#ECB22E', 180)}
            {arm('#E01E5A', 270)}
          </>
        );
      }
      case 'notion':
        // Black "N" on a white page.
        return (
          <>
            <rect x="3" y="2.4" width="18" height="19.2" rx="2.4" fill="#FFFFFF" />
            <path d="M17.2 2.4 21 6.2h-3.8Z" fill="#D9D9D9" />
            <path
              d="M7.4 17.6V6.6h2.7l4.1 6.3V6.6h2.7v11h-2.7l-4.1-6.3v6.3Z"
              fill="#111111"
            />
          </>
        );
      case 'confluence':
        // Two interlocking blue "C" arcs.
        return (
          <>
            <path
              d="M18.9 5.9A7.6 7.6 0 1 0 20.1 15"
              fill="none" stroke="#2684FF" strokeWidth="3.3" strokeLinecap="round"
            />
            <path
              d="M5.1 18.1A7.6 7.6 0 1 0 3.9 9"
              fill="none" stroke="#4C9AFF" strokeWidth="3.3" strokeLinecap="round"
            />
          </>
        );
      case 'github':
        // Octocat mark (simple-icons path), white on the dark tile.
        return (
          <path
            transform="translate(0.96 0.96) scale(0.92)"
            fill="#FFFFFF"
            d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12Z"
          />
        );
      case 'gitlab':
        // Tanuki fox: orange face, darker ears, yellow forehead.
        return (
          <>
            <path d="M3 3.5 9.2 8.2 5.2 13Z" fill="#E24329" />
            <path d="m21 3.5-6.2 4.7 4 4.8Z" fill="#E24329" />
            <path d="M9.2 8.2h5.6l4 4.8H5.2Z" fill="#FCA326" />
            <path d="M5.2 13h13.6L12 21.6Z" fill="#FC6D26" />
          </>
        );
      case 'outlook':
        // Blue envelope with the "O" tile overlapping its left edge.
        return (
          <>
            <rect x="6.4" y="5.2" width="15.6" height="13.6" rx="2" fill="#28A8EA" />
            <path d="M6.4 7.2 14.2 13l7.8-5.8V7a1.8 1.8 0 0 0-1.8-1.8H8.2A1.8 1.8 0 0 0 6.4 7Z" fill="#0F6CBD" />
            <rect x="2" y="6.8" width="10.4" height="10.4" rx="2" fill="#0A5CAB" />
            <circle cx="7.2" cy="12" r="3" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          </>
        );
      default:
        return <circle cx="12" cy="12" r="9" fill="none" stroke="#FFFFFF" strokeWidth="2" />;
    }
  })();
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="integration-mark">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="#202020" stroke="rgba(255,255,255,0.14)" />
      <g transform="translate(8 8)">{glyph}</g>
    </svg>
  );
}
