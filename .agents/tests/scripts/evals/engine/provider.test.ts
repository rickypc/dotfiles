import { expect, test } from 'bun:test';

import {
  DOCUMENT_INSTRUCTIONS,
  NO_SKILL_ANSWER,
  ROUTER_INSTRUCTIONS,
} from '../../../../scripts/evals/engine/provider.js';

test('asks document readers for a concise, document-grounded answer', () => {
  expect(DOCUMENT_INSTRUCTIONS).toContain('Locate the governing rule before choosing');
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'classify each named item independently by full path and explicit exclusions',
  );
  expect(DOCUMENT_INSTRUCTIONS).toContain('choose only the option whose complete set matches');
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'use only values assigned to the named route; never import values from a related route',
  );
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'Follow stated prerequisites unless the document explicitly grants an exception',
  );
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'verify that the chosen label maps to the exact option text supported by the document',
  );
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'For presentation questions, inspect actual line breaks and delimiter placement',
  );
  expect(DOCUMENT_INSTRUCTIONS).toContain('match the requested position before comparing titles');
  expect(DOCUMENT_INSTRUCTIONS).toContain('Output exactly one line');
  expect(DOCUMENT_INSTRUCTIONS).toContain('Compare every option with the resulting facts');
  expect(DOCUMENT_INSTRUCTIONS).toContain('one uppercase option label A-F');
  expect(DOCUMENT_INSTRUCTIONS).toContain('For file locations, check whether the source places');
  expect(DOCUMENT_INSTRUCTIONS).toContain('Keep single-consumer helpers with their executable');
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'verify the executable, argument order, and prerequisite',
  );
  expect(DOCUMENT_INSTRUCTIONS).toContain('If no option is supported, output Answer: NONE');
  expect(DOCUMENT_INSTRUCTIONS).toContain(
    'Do not add an explanation, evidence, punctuation, or any other text',
  );
});

test('routes by requested action and result instead of isolated keywords', () => {
  expect(ROUTER_INSTRUCTIONS).toContain(NO_SKILL_ANSWER);
  expect(ROUTER_INSTRUCTIONS).toContain('Classify; do not answer, complete, explain, or act');
  expect(ROUTER_INSTRUCTIONS).toContain(
    'Identify the requested action and result first, then the target',
  );
  expect(ROUTER_INSTRUCTIONS).toContain(
    'shared words, file types, named tools, PRs, or skill names alone do not qualify',
  );
  expect(ROUTER_INSTRUCTIONS).toContain('Vue is not React or React Native');
  expect(ROUTER_INSTRUCTIONS).toContain(
    'explaining pasted code, drawing a call graph from pasted code, or editing a named file',
  );
  expect(ROUTER_INSTRUCTIONS).toContain('implement review comments');
  expect(ROUTER_INSTRUCTIONS).toContain(
    'Skill Manager owns Agent Skill and agent policy lifecycle work',
  );
  expect(ROUTER_INSTRUCTIONS).toContain('including activation tuning and its training loop');
  expect(ROUTER_INSTRUCTIONS).toContain('An incomplete or malformed request');
  expect(ROUTER_INSTRUCTIONS).toContain('Output exactly one exact catalog skill name or NO_SKILL');
});
