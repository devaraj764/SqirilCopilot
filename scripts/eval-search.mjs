// Accuracy test for the brain's search: BM25 alone vs semantic alone vs hybrid, on a small hand-written archive.
// Run: SQIRIL_ML_DIR=<runtime dir> node scripts/eval-search.mjs   (the runtime must already be installed; see packages/core/lib/brain/embed.js)
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';
process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-eval-'));
const kb = await import('../packages/core/lib/brain/knowledge.js'), emb = await import('../packages/core/lib/brain/embed.js');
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

// Long documents whose answer is buried deep (past the first 1500 characters), as a whole-page vector never sees it.
// [key, kind, title, [[heading, text], ...]]
const LONG = [
 ['onb', 'doc', 'New hire onboarding handbook', [
  ['Welcome', 'Welcome to the team. This handbook walks through your first month: who to meet, which tools you get, and how work is organised across squads. Read it once, then keep it handy; most questions are answered here.'],
  ['Your first day', 'Arrive at ten, collect your laptop from the IT desk on the second floor and sign the equipment form. Your buddy will take you for lunch and introduce the people you will work with every day. There is no work expected on day one.'],
  ['Accounts and tools', 'You will receive email, the chat workspace, the code hosting organisation and the ticket tracker. Enable two factor authentication on all of them before the end of the first week. Password manager licences are issued by the security team.'],
  ['Working hours', 'Core hours are eleven to four so that people in different time zones overlap. Outside those hours work when it suits you. Meetings are avoided on Fridays and every team keeps a shared calendar of absences.'],
  ['Expenses', 'Keep receipts for travel, meals with clients and software subscriptions. Submit the claim in the finance portal within thirty days; anything older is rejected. Flights above 400 dollars need approval from your manager before booking.'],
  ['Parental leave', 'Primary caregivers receive twenty six weeks of fully paid leave, secondary caregivers eight weeks. Leave can be taken in blocks during the first year. Tell your manager at least two months before the expected date so cover can be planned.'],
  ['Office dog policy', 'Well behaved dogs are welcome on Wednesdays. Owners must keep them on a lead in shared areas, clean up after them and respect colleagues who are allergic. A quiet room is kept dog free at all times.'],
 ]],
 ['kube', 'page', 'Operating a Kubernetes cluster in production', [
  ['Introduction', 'Running containers at scale needs more than a deployment manifest. This guide collects lessons from operating clusters for several years: capacity, upgrades, observability and incident response.'],
  ['Capacity planning', 'Set resource requests from measured usage, not guesses. Leave twenty percent headroom on every node and spread replicas across zones. Review the numbers each quarter because workloads drift.'],
  ['Networking', 'Use network policies to deny traffic by default and allow only what a service needs. Keep ingress controllers on dedicated nodes. DNS latency is a common hidden cause of slow requests, so cache lookups locally.'],
  ['Secrets', 'Never bake credentials into images. Mount them from an external secret store and rotate them on a schedule. Audit who can read secrets in each namespace.'],
  ['Upgrades', 'Upgrade one minor version at a time, control plane first, then nodes in small batches. Read the deprecation notes beforehand and run the upgrade on a staging cluster that mirrors production. Always drain a node before replacing it so that pods move cleanly.'],
  ['Autoscaling', 'The horizontal autoscaler reacts to CPU or custom metrics; set a stabilisation window so replicas do not flap when traffic is spiky. Scale the cluster itself with a node autoscaler that respects pod disruption budgets.'],
  ['Backups', 'Back up the cluster state store every hour and test restoring it into an empty cluster once a month. A backup you have never restored is only a hope.'],
 ]],
 ['trip', 'doc', 'Japan trip planning notes', [
  ['Overview', 'Two weeks in October, starting in Tokyo and ending in Osaka. Budget is moderate, we prefer trains over flights, and we want a mix of cities, temples and food.'],
  ['Flights', 'Return tickets booked with a stopover in Singapore. Arrive on the third, leave on the seventeenth. Baggage allowance is twenty three kilograms each, so pack light for the souvenirs.'],
  ['Tokyo', 'Stay in Asakusa for five nights. Visit the fish market early in the morning, the old town temples, and the electronics district. Reserve the observation tower tickets online to skip the queue.'],
  ['Kyoto', 'Three nights near the station. Walk the bamboo grove at sunrise before the crowds, see the thousand red gates, and book a tea ceremony in advance because places are limited.'],
  ['Getting around', 'Buy the seven day rail pass before leaving home; it cannot be bought cheaply once you arrive. Load a transit card for local metros. Taxis are expensive, and most people do not speak English at small stations so keep addresses written in Japanese.'],
  ['Food list', 'Try ramen at a counter shop, conveyor belt sushi, okonomiyaki in Osaka, and convenience store egg sandwiches. Tipping is not customary and some restaurants are cash only.'],
  ['Allergies', 'Ask for the printed allergy card in Japanese stating a severe peanut allergy and show it at every restaurant. Carry the auto injector in hand luggage with the doctor note.'],
 ]],
 ['mlnotes', 'page', 'Training neural networks: practical notes', [
  ['Intro', 'Notes collected while training models: data first, then architecture, then tuning. Most failures come from the data pipeline rather than from the model.'],
  ['Data', 'Inspect samples by eye before anything else. Split by user or session, not by row, so near duplicates do not leak between train and test. Track class balance and fix labelling errors early.'],
  ['Baselines', 'Start with the simplest model that could work and record its score. A strong baseline often beats a clever architecture that was never compared to it.'],
  ['Optimisation', 'Use the adaptive optimiser with a warm up and then decay the learning rate. Clip gradients when the loss spikes. If the loss turns into not a number, lower the rate and check for divisions by zero in custom layers.'],
  ['Regularisation', 'Dropout, weight decay and augmentation fight overfitting. Early stopping on a validation set is the cheapest of all. Watch the gap between training and validation loss.'],
  ['Evaluation', 'Report more than accuracy: precision, recall and calibration by slice. A model that is right on average can fail badly on a small but important group. Keep a frozen test set that you touch only once at the end.'],
  ['Deployment', 'Quantise the model to cut memory and latency, then re-measure quality. Log inputs and predictions in production so drift can be detected and the model retrained.'],
 ]],
 ['mortgage', 'doc', 'Home loan comparison', [
  ['Summary', 'Three lenders compared for a twenty year loan of sixty lakh rupees. We look at rate, fees, flexibility and how the lender treats late payments.'],
  ['Lender A', 'Floating rate linked to the benchmark plus 2.1 percent. Processing fee half a percent. Part prepayment allowed without penalty. Online servicing is good and statements arrive monthly.'],
  ['Lender B', 'Slightly lower spread of 1.95 percent but a one percent processing fee and a lock in of two years. Customer support only by phone during office hours.'],
  ['Lender C', 'A public sector bank with the lowest rate but a slow approval process of up to six weeks. Requires physical visits to the branch for signatures.'],
  ['Documents', 'Salary slips for the last three months, bank statements for six months, the property agreement, identity and address proof, and the latest tax return. Self employed applicants add audited accounts for two years.'],
  ['Hidden charges', 'Ask about legal verification fees, valuation charges, insurance that the bank pushes bundled with the loan, and the penalty for switching to another lender. Convert the rate difference into rupees over the full term before deciding.'],
  ['Decision', 'Choose lender A for its flexible prepayment, and negotiate the processing fee down. Revisit the rate after one year.'],
 ]],
 ['garden', 'page', 'Vegetable garden month by month', [
  ['Overview', 'A calendar for a small backyard plot in a temperate climate, with what to sow, transplant and harvest each month.'],
  ['Early spring', 'Start tomatoes, peppers and aubergines indoors on a bright windowsill. Sow peas and spinach directly once the soil can be worked. Prepare beds with compost.'],
  ['Late spring', 'Harden off seedlings for a week, then transplant after the last frost. Sow beans, courgettes and cucumbers. Mulch to keep weeds down and water at the roots.'],
  ['Summer', 'Water deeply twice a week instead of a little every day. Pinch out side shoots on tomatoes and tie them to stakes. Harvest courgettes small and often.'],
  ['Pests', 'Slugs eat young lettuce at night: use beer traps or copper tape. Aphids on beans can be washed off with a hose. Attract ladybirds with flowers and avoid broad spectrum sprays that kill the helpful insects too.'],
  ['Autumn', 'Lift potatoes after the foliage dies back and cure them in the dark. Sow garlic in November. Plant a green manure on empty beds to feed the soil over winter.'],
  ['Tools', 'A good fork, trowel, hand pruners and a watering can with a fine rose are enough. Clean and oil the blades before storing for winter.'],
 ]],
];
// Generic text every long page also has (navigation notes, revision history, boilerplate), which pushes the later sections deep.
const FILLER = [
 'This document is maintained by a small group and reviewed every few months. If something looks out of date, tell the owners so it can be corrected, and check the revision history at the bottom for what changed recently.',
 'Readers come from different backgrounds, so terms are explained when first used. Where a link is given it points to a longer discussion, which is optional reading for people who want more detail than the summary provides.',
 'Examples throughout are simplified. Real situations have more exceptions, and the right choice depends on context, timing and the preferences of the people involved. Use judgement, and ask a colleague when unsure.',
 'Sections can be read in any order. A short list of related pages is collected at the end, together with a glossary and answers to a few questions that people ask again and again about the process described here.',
 'Changes to this page are announced in the usual channel. Comments are welcome and suggestions are usually folded into the next revision, with credit to the person who raised them.',
 'Nothing here is legal, medical or financial advice. It is a working summary, written for convenience, and it may not fit every case. Please read the original sources when the stakes are high.',
];
const LONG_QUERIES = [
 ['deep', 'how many weeks off do new parents get', 'onb'], ['deep', 'are pets allowed in the workplace', 'onb'], ['deep', 'what is the limit before I need approval for a flight', 'onb'],
 ['deep', 'how to safely move pods off a machine before maintenance', 'kube'], ['deep', 'stop pod counts bouncing up and down with bursty load', 'kube'], ['deep', 'verify that the state backups actually work', 'kube'],
 ['deep', 'how to tell restaurants about my nut allergy abroad', 'trip'], ['deep', 'buy the train pass before leaving home', 'trip'],
 ['deep', 'training loss becomes NaN what to do', 'mlnotes'], ['deep', 'making the model smaller and faster for production', 'mlnotes'], ['deep', 'measure performance beyond accuracy on subgroups', 'mlnotes'],
 ['deep', 'what paperwork do banks want for a property loan', 'mortgage'], ['deep', 'extra costs the bank does not advertise', 'mortgage'],
 ['deep', 'getting rid of slugs on lettuce', 'garden'], ['deep', 'when to plant garlic', 'garden'],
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
 ['keyword', 'Notion project page task database', 'notion'], ['keyword', '28000', 'rent'], ['keyword', '30000 euros', 'visa'], ['keyword', 'zero depreciation', 'car'], ['keyword', 'Team 79 dollars', 'news'], ['keyword', 'consumer number', 'elec'], ['keyword', 'discharge summary', 'health'], ['keyword', 'Dutch oven', 'recipe'], ['keyword', 'RAM notebooks keyboards', 'laptop'], ['keyword', 'bamboo grove', 'trip'], ['keyword', 'ladybirds', 'garden'], ['keyword', 'Lisbon', 'flight'], ['keyword', 'Stripe restricted key', 'stripe'],
];

for (const [key, kind, title, text] of ITEMS) kb.add({ kind, title, content: text, source: 'eval' });
for (const [key, kind, title, secs] of LONG) { kb.add({ kind, title, content: secs.map(([h, t], i) => (i ? `## ${h}\n\n${t}` : `# ${title}\n\n${t}`) + (i === 2 ? '\n\n' + FILLER.join('\n\n') : '')).join('\n\n'), source: 'eval' }); ITEMS.push([key, kind, title, '']); }
QUERIES.push(...LONG_QUERIES);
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
  'Hybrid': async (q) => (await kb.search(q, 10)).map((x) => x.id),
};
for (const cat of ['paraphrase', 'keyword', 'deep', 'all']) {
  console.log(`\n${cat.toUpperCase()} queries (${QUERIES.filter((q) => cat === 'all' || q[0] === cat).length})`);
  console.log('mode'.padEnd(16) + 'top-1'.padStart(8) + 'top-3'.padStart(8) + 'MRR'.padStart(8));
  for (const [name, fn] of Object.entries(modes)) {
    let n = 0, h1 = 0, h3 = 0, rr = 0;
    for (const [c, q, key] of QUERIES) { if (cat !== 'all' && c !== cat) continue; const ranked = await fn(q); const s = score(ranked, idOf.get(key)); if (process.env.EVAL_VERBOSE && cat === 'all' && name.startsWith('Hybrid') && !s.hit1) console.log(`   miss: "${q}" want ${key}, got ${ranked.slice(0, 3).map((id) => [...idOf].find(([, v]) => v === id)?.[0]).join(', ')}`); n++; h1 += s.hit1; h3 += s.hit3; rr += s.rr; }
    console.log(name.padEnd(16) + `${(100 * h1 / n).toFixed(0)}%`.padStart(8) + `${(100 * h3 / n).toFixed(0)}%`.padStart(8) + (rr / n).toFixed(2).padStart(8));
  }
}
// Questions the archive has no answer to: fewer results is better (noise), measured on the real search path
const NONE = ['what time is it in Tokyo', 'book a table for dinner', 'who won the football match yesterday', 'convert 50 dollars to euros', 'how tall is mount everest', 'play some relaxing music', 'translate hello to french', 'what is the capital of australia', 'latest news about the election', 'how many calories in a banana'];
{ let tot = 0, any = 0; for (const q of NONE) { const r = await kb.search(q, 5); tot += r.length; if (r.length) any++; if (process.env.EVAL_VERBOSE) console.log(`   none: "${q}" -> ${r.length}`); } console.log(`\nunanswerable queries (${NONE.length}): ${any} returned something, ${(tot / NONE.length).toFixed(1)} results on average (lower is better)`); }
const t1 = Date.now(); for (let i = 0; i < 10; i++) await kb.search('how do I cancel a subscription', 5); console.log(`\nhybrid search latency: ${((Date.now() - t1) / 10).toFixed(0)} ms/query`);
try { const pid = (await import('node:child_process')).execSync("ps -eo rss,args | grep embed-worker | grep -v grep | head -1 | awk '{print $1}'").toString().trim(); if (pid) console.log(`embedder process memory: ${Math.round(pid / 1024)} MB`); } catch {}
process.exit(0);
