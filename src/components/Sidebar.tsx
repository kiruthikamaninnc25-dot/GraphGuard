'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  {
    section: 'Investigate',
    items: [
      { href: '/', label: 'Overview', icon: 'grid' },
      { href: '/customers', label: 'Customers', icon: 'user' },
      { href: '/rings', label: 'Identity rings', icon: 'ring' },
    ],
  },
  {
    section: 'Money movement',
    items: [
      { href: '/flows', label: 'Suspicious flows', icon: 'flow' },
      { href: '/paths', label: 'Connection finder', icon: 'path' },
    ],
  },
  {
    section: 'Reference',
    items: [{ href: '/model', label: 'Data model', icon: 'book' }],
  },
] as const;

function Icon({ name }: { name: string }) {
  const common = {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (name) {
    case 'grid':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case 'user':
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="3.4" />
          <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
        </svg>
      );
    case 'ring':
      return (
        <svg {...common}>
          <circle cx="12" cy="5" r="2.2" />
          <circle cx="5" cy="16" r="2.2" />
          <circle cx="19" cy="16" r="2.2" />
          <path d="M10.4 6.6 6.3 14M13.6 6.6 17.7 14M7.2 16h9.6" />
        </svg>
      );
    case 'flow':
      return (
        <svg {...common}>
          <path d="M3 7h11M3 17h7" />
          <path d="m11 4 3 3-3 3M7 14l3 3-3 3" />
          <circle cx="19" cy="12" r="2.2" />
        </svg>
      );
    case 'path':
      return (
        <svg {...common}>
          <circle cx="5" cy="6" r="2.2" />
          <circle cx="19" cy="18" r="2.2" />
          <path d="M5 8.2v4a3.5 3.5 0 0 0 3.5 3.5h8" strokeDasharray="3 2.5" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H19v16H5.5A1.5 1.5 0 0 1 4 18.5Z" />
          <path d="M8 8h7M8 12h7" />
        </svg>
      );
  }
}

export default function Sidebar() {
  const pathname = usePathname();

  const isCurrent = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside className="sidebar">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden>
          <path
            d="M16 2.5 27 7v9.2C27 22.9 22.3 28.3 16 30 9.7 28.3 5 22.9 5 16.2V7Z"
            stroke="var(--accent)"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <circle cx="16" cy="11.5" r="2.4" fill="var(--accent)" />
          <circle cx="11" cy="20" r="2.1" fill="var(--entity-address)" />
          <circle cx="21" cy="20" r="2.1" fill="var(--entity-device)" />
          <path d="m14.6 13.6-2 4.3M17.4 13.6l2 4.3M13.1 20h5.8" stroke="var(--border-strong)" strokeWidth="1.3" />
        </svg>
        <div>
          <div className="brand-name">GraphGuard</div>
          <div className="brand-sub">Fraud graph</div>
        </div>
      </div>

      {NAV.map((group) => (
        <nav key={group.section} className="nav" aria-label={group.section}>
          <div className="nav-label">{group.section}</div>
          {group.items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="nav-item"
              aria-current={isCurrent(item.href) ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              {item.label}
            </Link>
          ))}
        </nav>
      ))}

      <div className="sidebar-foot">
        Graph data served by CognoDB over Bolt.
        <br />
        openCypher · Neo4j driver
      </div>
    </aside>
  );
}
