// Accuracy test for the brain's search: BM25 alone vs semantic alone vs hybrid, on a small hand-written archive.
// Run: SQIRIL_ML_DIR=<runtime dir> node scripts/eval-search.mjs   (the runtime must already be installed; see core/lib/embed.js)
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';
process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-eval-'));
const kb = await import('../core/lib/knowledge.js'), emb = await import('../core/lib/embed.js');
if (!emb.installed()) { console.error('runtime not installed'); process.exit(1); }

// [key, kind, title, text]
const ITEMS = [
 ['inv', 'episode', 'Downloaded supplier invoices', 'Opened the vendor portal, downloaded the March bills as PDF files and saved them to the Accounting folder.'],
 ['flight', 'episode', 'Booked a trip to Lisbon', 'Searched airline tickets from Hyderabad to Lisbon for 12 June, chose the cheapest return fare and stopped before paying.'],
 ['gh', 'episode', 'Created a GitHub access token', 'Generated a classic personal token with repo scope for the Sqiril project and stored it through the connector.'],
 ['tax', 'doc', 'Income tax filing checklist', 'Documents needed for the annual return: salary slips, Form 16, investment proofs, bank interest certificates, rent receipts.'],
 ['recipe', 'page', 'Easy sourdough bread recipe', 'Mix flour, water, salt and starter. Fold every 30 minutes, proof overnight in the fridge, bake in a Dutch oven at 230 degrees.'],
 ['react', 'page', 'React useEffect cleanup explained', 'Return a function from useEffect to unsubscribe listeners and cancel timers when the component unmounts or dependencies change.'],
 ['sql', 'page', 'PostgreSQL index types', 'B-tree, hash, GIN and GiST indexes: when to use each, and how partial indexes speed up queries on a subset of rows.'],
 ['docker', 'page', 'Docker container keeps restarting', 'Check the logs with docker logs, look at the exit code, and fix a failing health check or a missing environment variable.'],
 ['visa', 'doc', 'Schengen visa application notes', 'Appointment at the consulate, passport photos, travel insurance of 30000 euros, hotel bookings and bank statements for six months.'],
 ['gym', 'episode', 'Cancelled the gym membership', 'Logged in to the fitness club site, found the subscription page and cancelled the monthly plan, confirmation email received.'],
 ['elec', 'episode', 'Paid the electricity bill', 'Opened the power company website, entered the consumer number and paid 1840 rupees by UPI.'],
 ['laptop', 'page', 'Best laptops for programming 2026', 'Comparison of thin and light notebooks with 32GB RAM, good keyboards and long battery life for developers.'],
 ['cv', 'doc', 'Resume draft', 'Senior frontend engineer with 8 years of experience in React, TypeScript and design systems. Led a team of five.'],
 ['mtg', 'episode', 'Scheduled a call with the design team', 'Found a free slot on Thursday afternoon in the calendar and sent invitations to the three designers.'],
 ['cors', 'page', 'Fixing CORS errors in the browser', 'The server must send Access-Control-Allow-Origin. For credentials also set Allow-Credentials and a specific origin, not a wildcard.'],
 ['stripe', 'episode', 'Connected Stripe', 'Created a restricted secret key with read-only access to charges and customers and saved it as a connector.'],
 ['health', 'doc', 'Health insurance claim steps', 'Submit the hospital discharge summary, original bills and the claim form to the insurer within 30 days of discharge.'],
 ['sleep', 'page', 'How to improve sleep quality', 'Keep a fixed schedule, avoid caffeine after noon, dim the lights in the evening and keep the bedroom cool and dark.'],
 ['rent', 'doc', 'Apartment rental agreement', 'Eleven month lease, monthly rent 28000, security deposit of two months, notice period of one month.'],
 ['py', 'page', 'Python virtual environments', 'Create an isolated environment with python -m venv, activate it, and install packages with pip so projects do not conflict.'],
 ['ssl', 'episode', 'Renewed the SSL certificate', 'Logged in to the domain registrar, requested a new certificate for the website and installed it on the server before it expired.'],
 ['news', 'data', 'Competitor pricing table', 'Plan names and monthly prices for three rival products: Basic 9 dollars, Pro 29 dollars, Team 79 dollars.'],
 ['pdf', 'episode', 'Merged PDF files', 'Combined five scanned contracts into one PDF and reduced the file size for emailing.'],
 ['bank', 'episode', 'Downloaded bank statement', 'Signed in to net banking and exported the last six months of transactions as a CSV file.'],
 ['hotel', 'page', 'Cheap hotels in Paris near the Eiffel Tower', 'List of budget accommodation within walking distance, with prices per night and guest ratings.'],
 ['err500', 'page', 'Error ERR_CONNECTION_REFUSED on localhost:3000', 'The dev server is not running or is listening on another port. Start it again and check which process holds the port.'],
 ['gdpr', 'doc', 'Data protection policy draft', 'How personal data is collected, stored and deleted, user consent, and the right to request erasure.'],
 ['car', 'episode', 'Renewed car insurance', 'Compared quotes from four providers, picked the comprehensive plan with zero depreciation and paid online.'],
 ['wifi', 'page', 'Router keeps dropping Wi-Fi', 'Change the wireless channel, update the firmware, move the router away from the microwave and reboot weekly.'],
 ['slack', 'episode', 'Posted the weekly update in Slack', 'Wrote a summary of the sprint progress and posted it to the engineering channel.'],
 ['marathon', 'page', 'Half marathon training plan', 'Twelve week schedule with three runs a week, a long run on Sunday, and a taper in the final fortnight.'],
 ['notion', 'episode', 'Created a project page in Notion', 'Made a new page with a task database, a status board and links to the design files.'],
 ['passport', 'doc', 'Passport renewal documents', 'Old passport, address proof, birth certificate and two photographs; book the appointment at the passport office.'],
 ['cat', 'page', 'Why does my cat knock things off tables', 'Cats do it for attention, curiosity and to test objects; provide toys and play more.'],
 ['aws', 'episode', 'Reduced the cloud bill', 'Found idle servers and unattached disks in the console, deleted them and set a budget alert.'],
 ['git', 'page', 'Undo the last git commit', 'Use git reset --soft HEAD~1 to keep the changes, or git revert to create a new commit that cancels it.'],
 ['tz', 'doc', 'Meeting notes: launch planning', 'Decided launch date, owners for marketing and support, and the risks around the payment provider migration.'],
 ['kyc', 'episode', 'Completed KYC for the trading account', 'Uploaded the identity card and a selfie, verified the phone number and waited for approval.'],
];
// [query, key] - paraphrase = shares few or no content words; keyword = exact terms/ids
const QUERIES = [
 ['paraphrase', 'bills I got from the vendor', 'inv'], ['paraphrase', 'plane tickets to Portugal', 'flight'], ['paraphrase', 'login credential for my code hosting account', 'gh'],
 ['paraphrase', 'what papers do I need for yearly government money filing', 'tax'], ['paraphrase', 'how to make homemade loaf with wild yeast', 'recipe'],
 ['paraphrase', 'stop memory leaks when a component goes away', 'react'], ['paraphrase', 'make database lookups faster', 'sql'], ['paraphrase', 'my app container crashes in a loop', 'docker'],
 ['paraphrase', 'permit to travel to Europe', 'visa'], ['paraphrase', 'stopped paying for workout club', 'gym'], ['paraphrase', 'settled the power utility payment', 'elec'],
 ['paraphrase', 'notebook computer recommendations for coders', 'laptop'], ['paraphrase', 'my work history document', 'cv'], ['paraphrase', 'set up a meeting with the designers', 'mtg'],
 ['paraphrase', 'cross-origin request blocked by my browser', 'cors'], ['paraphrase', 'payments platform api access', 'stripe'], ['paraphrase', 'how to get reimbursed for a hospital stay', 'health'],
 ['paraphrase', 'tips to rest better at night', 'sleep'], ['paraphrase', 'contract for the flat I live in', 'rent'], ['paraphrase', 'keep python packages separate per project', 'py'],
 ['paraphrase', 'https lock expiring on my site', 'ssl'], ['paraphrase', 'what do rival companies charge', 'news'], ['paraphrase', 'join several documents into a single file', 'pdf'],
 ['paraphrase', 'transaction history from my account', 'bank'], ['paraphrase', 'affordable places to stay in France', 'hotel'], ['paraphrase', 'privacy rules for customer information', 'gdpr'],
 ['paraphrase', 'vehicle cover renewal', 'car'], ['paraphrase', 'internet connection keeps cutting out at home', 'wifi'], ['paraphrase', 'team status message to engineers', 'slack'],
 ['paraphrase', 'running programme for 21 kilometres', 'marathon'], ['paraphrase', 'identity document for international travel needs replacing', 'passport'],
 ['paraphrase', 'pet misbehaving on furniture', 'cat'], ['paraphrase', 'cut down infrastructure costs', 'aws'], ['paraphrase', 'revert my most recent change in version control', 'git'],
 ['paraphrase', 'identity verification for my brokerage', 'kyc'], ['paraphrase', 'what we agreed about the release', 'tz'],
 ['keyword', 'ERR_CONNECTION_REFUSED', 'err500'], ['keyword', 'git reset --soft HEAD~1', 'git'], ['keyword', 'Form 16 salary slips', 'tax'], ['keyword', 'Dutch oven 230 degrees', 'recipe'],
 ['keyword', 'Access-Control-Allow-Origin', 'cors'], ['keyword', 'GIN GiST indexes', 'sql'], ['keyword', 'Schengen', 'visa'], ['keyword', 'UPI 1840', 'elec'], ['keyword', 'python -m venv', 'py'],
 ['keyword', 'Notion project page task database', 'notion'], ['keyword', 'Lisbon', 'flight'], ['keyword', 'Stripe restricted key', 'stripe'],
];

for (const [key, kind, title, text] of ITEMS) kb.add({ kind, title, content: text, source: 'eval' });
const idOf = new Map(); // key -> id by title
const all = kb.list(); for (const [key, , title] of ITEMS) idOf.set(key, all.find((r) => r.title === title).id);

const t0 = Date.now();
emb.setModel(process.env.EVAL_MODEL || emb.DEFAULT_MODEL);
await kb.backfill();
const st = kb.vecStats(); console.log(`model ${emb.currentModel()}: embedded ${st.done}/${st.total} items in ${Date.now() - t0} ms`);

const score = (ranked, want) => { const i = ranked.indexOf(want); return { hit1: i === 0, hit3: i >= 0 && i < 3, rr: i >= 0 && i < 10 ? 1 / (i + 1) : 0 }; };
const modes = {
  'BM25 only': async (q) => { emb.setEnabled(false); const r = await kb.search(q, 10); emb.setEnabled(true); return r.map((x) => x.id); },
  'Semantic only': async (q) => (await kb.vectorHits(q, 10) || []).map((x) => x.id),
  'Hybrid (RRF)': async (q) => (await kb.search(q, 10)).map((x) => x.id),
};
for (const cat of ['paraphrase', 'keyword', 'all']) {
  console.log(`\n${cat.toUpperCase()} queries (${QUERIES.filter((q) => cat === 'all' || q[0] === cat).length})`);
  console.log('mode'.padEnd(16) + 'top-1'.padStart(8) + 'top-3'.padStart(8) + 'MRR'.padStart(8));
  for (const [name, fn] of Object.entries(modes)) {
    let n = 0, h1 = 0, h3 = 0, rr = 0;
    for (const [c, q, key] of QUERIES) { if (cat !== 'all' && c !== cat) continue; const s = score(await fn(q), idOf.get(key)); n++; h1 += s.hit1; h3 += s.hit3; rr += s.rr; }
    console.log(name.padEnd(16) + `${(100 * h1 / n).toFixed(0)}%`.padStart(8) + `${(100 * h3 / n).toFixed(0)}%`.padStart(8) + (rr / n).toFixed(2).padStart(8));
  }
}
const t1 = Date.now(); for (let i = 0; i < 10; i++) await kb.search('how do I cancel a subscription', 5); console.log(`\nhybrid search latency: ${((Date.now() - t1) / 10).toFixed(0)} ms/query`);
try { const pid = (await import('node:child_process')).execSync("ps -eo rss,args | grep embed-worker | grep -v grep | head -1 | awk '{print $1}'").toString().trim(); if (pid) console.log(`embedder process memory: ${Math.round(pid / 1024)} MB`); } catch {}
process.exit(0);
