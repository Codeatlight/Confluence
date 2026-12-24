import * as Y from 'yjs';

import { addCard, addLabel, addMember, initBoard, readBoard } from '@confluence/board';

/**
 * Sample content for the first board on a new device: a student tech team planning a college
 * fest. Due dates are set relative to today so the board always shows something overdue,
 * something due this week and something later. Replace or delete freely.
 */
export const SAMPLE_TITLE = 'Spring fest 2027 · Tech team';

function inDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function seedSampleBoard(doc: Y.Doc) {
  initBoard(doc, { title: SAMPLE_TITLE, columns: ['Ideas', 'To do', 'Doing', 'Review', 'Done'], accent: 'river' });
  doc.transact(() => {
    const aanya = addMember(doc, 'Aanya Gupta', 18);
    const kabir = addMember(doc, 'Kabir Mehta', 140);
    const riya = addMember(doc, 'Riya Sharma', 200);
    const dev = addMember(doc, 'Dev Malhotra', 280);

    const urgent = addLabel(doc, 'Urgent', 'red');
    const budget = addLabel(doc, 'Needs budget', 'amber');
    const design = addLabel(doc, 'Design', 'blue');
    const website = addLabel(doc, 'Website', 'teal');
    const sponsors = addLabel(doc, 'Sponsors', 'green');

    const [ideas, todo, doing, review, done] = readBoard(doc).columns.map((c) => c.id) as [string, string, string, string, string];

    addCard(doc, ideas, { title: 'Live leaderboard on the hall screens during the hackathon', labels: [website] });
    addCard(doc, ideas, { title: 'Ask the robotics club for a demo stall', assignee: dev });
    addCard(doc, ideas, { title: 'Late-night food trucks near Block C', labels: [budget] });

    addCard(doc, todo, { title: 'Book the main auditorium for the opening night', labels: [urgent], assignee: aanya, due: inDays(-2) });
    addCard(doc, todo, { title: 'Volunteer sign-up form (60 people, 3 shifts)', assignee: kabir, due: inDays(3) });
    addCard(doc, todo, { title: 'Get quotes for stage lights and sound', labels: [budget], assignee: dev, due: inDays(9) });
    addCard(doc, todo, { title: 'Poster sizes for the gate and the canteen', labels: [design] });

    addCard(doc, doing, { title: 'Sponsor deck v2 with last year’s footfall', labels: [sponsors, design], assignee: riya, due: inDays(1) });
    addCard(doc, doing, { title: 'Event schedule page on the fest website', labels: [website], assignee: kabir, due: inDays(5) });
    addCard(doc, doing, { title: 'Wi-Fi plan for 400 hackathon laptops', assignee: dev, due: inDays(12) });

    addCard(doc, review, { title: 'Registration flow with UPI receipts', labels: [website], assignee: aanya, due: inDays(2) });
    addCard(doc, review, { title: 'Lanyard and badge design', labels: [design], assignee: riya });

    addCard(doc, done, { title: 'Pick the fest dates with the student council', assignee: aanya });
    addCard(doc, done, { title: 'Theme vote: “Confluence of Ideas”', assignee: riya });
  });
}
