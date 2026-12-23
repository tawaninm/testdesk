export type TourName = "projects" | "project" | "run";

export interface TourStep {
  /** What is lit. A step whose target is not on the page is left out. */
  target: string;
  title: string;
  text: string;
}

/** Three short tours, each shown where it is needed first: the list of projects, a project, an open run. */
export const TOURS: Record<TourName, readonly TourStep[]> = {
  projects: [
    {
      target: "main table",
      title: "Every project is a line of its own",
      text: "It holds the test cases, test runs and bugs of one product. Open one to look around.",
    },
    {
      target: "main .page-header-actions button",
      title: "Start with a project",
      text: "Testing something new? Make a project for it here, then add your team under Members.",
    },
  ],
  project: [
    {
      target: '.project-nav a[href$="/cases"]',
      title: "First, write test cases",
      text: "A test case is a list of steps and what you should see. Write it once and use it in every run.",
    },
    {
      target: '.project-nav a[href$="/runs"]',
      title: "Then start a run",
      text: "Choose cases and go through them one by one. Each gets a result: passed, failed, blocked or skipped.",
    },
    {
      target: '.project-nav a[href$="/bugs"]',
      title: "A failed case becomes a bug",
      text: "The report starts with the steps and your note filled in. Follow it here until the fix is verified.",
    },
    {
      target: ".project-nav li:first-child a",
      title: "See where things stand",
      text: "Bugs that are not fixed yet, the pass rate of the latest runs, and who did what.",
    },
  ],
  run: [
    {
      target: 'main ol[aria-label="Cases in this run"]',
      title: "Every stop is a case",
      text: "The black one is the case you are testing. Click a stop to go to its case.",
    },
    {
      target: "main .step-list > li",
      title: "Follow the steps",
      text: "Do what it says and compare it with what you should see. “Fails here” fails the case and starts your note with the step.",
    },
    {
      target: '[role="group"][aria-label="Result"]',
      title: "Give the case a result",
      text: "Click one, or press P, F, B or S. It is saved at once and the next case comes up. Undo takes it back.",
    },
  ],
};
