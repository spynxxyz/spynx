/* SPYNX — the ONE source of token + link data for the whole site.
   Pages load it as /config.js?v=<hash> and re-read it every ~15 s, when the tab becomes visible again and before any
   COMING SOON dialog, so a new CA or link shows up without a reload. Empty string = not set yet. */
window.SPYNX = {
  name: 'SPYNX',
  ticker: 'SPYNX',
  website: 'https://spynx.xyz',
  chain: { id: 4663, name: 'Robinhood Chain', explorer: 'https://robinhoodchain.blockscout.com' },
  launchpad: 'Pons',
  contractAddress: '',            // $SPYNX contract (42 chars). Shown ONLY in the home hero. Empty = "CA coming soon".
  links: {
    x: '',                        // https://x.com/<handle>
    telegram: 'https://t.me/spynxxyz', // official channel (group: t.me/spynxchat)
    github: '',                   // https://github.com/<org>/<repo> once public
    pons: '',                     // empty = built from the CA: https://ponsfamily.com/launchpad/<CA>
  },
  teamWallets: [],                // [{ label: 'Dev wallet', address: '0x…' }] published at launch on /verify
  redirectToDomain: false,
};
