// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const dir = new URL('.', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: no GITHUB_TOKEN set, skipping. The cards will use sample data.');
  process.exit(0);
}

const LANGS = 'languages(first: 10, orderBy: {field: SIZE, direction: DESC}) { edges { size node { name } } }';
const query = `query($login: String!) {
  user(login: $login) {
    createdAt
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      totalCount
      nodes { nameWithOwner stargazerCount ${LANGS} }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
      commitContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner isPrivate ${LANGS} }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});
const body = await res.json();
if (!res.ok || body.errors) {
  console.error('fetch: GitHub API error', res.status, JSON.stringify(body.errors ?? body));
  process.exit(1);
}

const u = body.data.user;
const cc = u.contributionsCollection;

// Language bytes across my public repos and every public repo I committed to this year.
const repos = new Map();
for (const r of u.repositories.nodes) repos.set(r.nameWithOwner, r);
for (const { repository: r } of cc.commitContributionsByRepository) if (!r.isPrivate) repos.set(r.nameWithOwner, r);
const languages = {};
for (const r of repos.values())
  for (const e of r.languages.edges) languages[e.node.name] = (languages[e.node.name] ?? 0) + e.size;

const data = {
  fetchedAt: new Date().toISOString(),
  createdAt: u.createdAt,
  stats: {
    commits: cc.totalCommitContributions, // public commits, last 12 months
    private: cc.restrictedContributionsCount, // private contributions, last 12 months
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    stars: u.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0),
    repos: u.repositories.totalCount,
    followers: u.followers.totalCount,
  },
  languages,
  calendar: {
    total: cc.contributionCalendar.totalContributions,
    days: cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays.map((d) => [d.date, d.contributionCount])),
  },
};

await mkdir(new URL('data/', dir), { recursive: true });
await writeFile(new URL('data/github.json', dir), JSON.stringify(data, null, 2));
console.log(`fetch: saved ${data.calendar.days.length} days, ${repos.size} repos, ${Object.keys(languages).length} languages`);
