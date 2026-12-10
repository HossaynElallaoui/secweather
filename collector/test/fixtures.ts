import type { SourceConfig } from '../src/types.js';

export const source: SourceConfig = {
  id: 'test-source',
  name: 'Test Source',
  kind: 'rss',
  url: 'https://example.com/feed',
};

export const kevPayload = {
  title: 'CISA Catalog of Known Exploited Vulnerabilities',
  count: 1,
  vulnerabilities: [
    {
      cveID: 'CVE-2026-136858',
      vendorProject: 'JetBrains',
      product: 'TeamCity',
      vulnerabilityName: 'JetBrains TeamCity Authorization Bypass Vulnerability',
      dateAdded: '2026-12-10',
      shortDescription: 'TeamCity contains an authorization bypass that allows an attacker to take over a build agent.',
      requiredAction: 'Apply mitigations in accordance with vendor instructions.',
      dueDate: '2026-12-13',
      knownRansomwareCampaignUse: 'Unknown',
      cwes: ['CWE-639'],
      notes: 'https://blog.jetbrains.com/teamcity/2026/12/cve-2026-136858',
    },
  ],
};

export const nvdPayload = {
  resultsPerPage: 2,
  startIndex: 0,
  totalResults: 2,
  vulnerabilities: [
    {
      cve: {
        id: 'CVE-2026-1111',
        published: '2026-12-09T00:00:00.000',
        vulnStatus: 'Analyzed',
        descriptions: [{ lang: 'en', value: 'Acme Widget allows cross-site scripting via the search parameter.' }],
        metrics: {
          cvssMetricV31: [
            { type: 'Secondary', cvssData: { baseScore: 5.0 } },
            { type: 'Primary', cvssData: { baseScore: 9.8 } },
          ],
        },
        weaknesses: [{ description: [{ lang: 'en', value: 'CWE-79' }] }],
        configurations: [
          {
            nodes: [
              {
                operator: 'OR',
                cpeMatch: [
                  {
                    vulnerable: true,
                    criteria: 'cpe:2.3:a:acme:widget:*:*:*:*:*:*:*:*',
                    versionEndExcluding: '2.4.1',
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      cve: {
        id: 'CVE-2026-2222',
        published: '2026-12-08T00:00:00.000',
        vulnStatus: 'Analyzed',
        cisaVulnerabilityName: 'Acme Widget Buffer Overflow',
        descriptions: [{ lang: 'en', value: 'Acme Widget contains a buffer overflow.' }],
        metrics: { cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: 7.5 } }] },
      },
    },
  ],
};

export const ghsaPayload = [
  {
    ghsa_id: 'GHSA-abcd-1234-efgh',
    cve_id: 'CVE-2026-3333',
    html_url: 'https://github.com/advisories/GHSA-abcd-1234-efgh',
    summary: 'Next.js cache poisoning',
    description: '<p>Next.js is vulnerable to <strong>cache poisoning</strong>.</p>',
    severity: 'critical',
    published_at: '2026-12-07T10:00:00Z',
    withdrawn_at: null,
    vulnerabilities: [
      {
        package: { ecosystem: 'npm', name: 'next' },
        vulnerable_version_range: '>= 13.0.0, < 13.4.2',
        first_patched_version: '13.4.2',
      },
    ],
    cvss_severities: { cvss_v3: { score: 9.6, vector_string: 'CVSS:3.1/AV:N' } },
  },
  {
    ghsa_id: 'GHSA-with-drawn',
    cve_id: 'CVE-2026-4444',
    html_url: 'https://github.com/advisories/GHSA-with-drawn',
    summary: 'Withdrawn advisory',
    description: 'Withdrawn',
    severity: 'high',
    published_at: '2026-12-06T10:00:00Z',
    withdrawn_at: '2026-12-07T10:00:00Z',
    vulnerabilities: [],
  },
  {
    ghsa_id: 'GHSA-nocve-0000',
    cve_id: null,
    html_url: 'https://github.com/advisories/GHSA-nocve-0000',
    summary: 'Ruby gem issue',
    description: 'A ruby gem issue',
    severity: 'medium',
    published_at: '2026-12-05T10:00:00Z',
    withdrawn_at: null,
    identifiers: [{ type: 'GHSA', value: 'GHSA-nocve-0000' }],
    vulnerabilities: [
      { package: { ecosystem: 'rubygems', name: 'rack' }, vulnerable_version_range: '< 3.0.9', first_patched_version: '3.0.9' },
    ],
  },
];

export const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Example Security News</title>
    <item>
      <title>Critical flaw actively exploited in Acme Widget</title>
      <link>https://example.com/news/acme-critical?utm_source=rss</link>
      <description><![CDATA[<p>Attackers are <b>actively exploited</b> a critical bug. Read more.</p>]]></description>
      <pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>New feature release</title>
      <link>http://example.com/news/insecure-link</link>
      <description>Plain text summary</description>
      <pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Old news</title>
      <link>https://example.com/news/old</link>
      <description>Old summary</description>
      <pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>No date item</title>
      <link>https://example.com/news/no-date</link>
      <description>No date summary</description>
    </item>
  </channel>
</rss>`;

export const atomXml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Example Atom</title>
  <entry>
    <title>Patch released for CVE-2026-7777</title>
    <link rel="alternate" href="https://example.com/atom/patch"/>
    <link rel="self" href="https://example.com/atom/patch.xml"/>
    <updated>2026-12-09T12:00:00Z</updated>
    <summary type="html">&lt;p&gt;A patch is available.&lt;/p&gt;</summary>
  </entry>
</feed>`;
