import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanRepairReply, samePlaceholders, textRepairPrompt } from '../lib/text-audit.ts';

test('placeholders must survive a repair unchanged and in order', () => {
  const before = 'Look at ![](asset:fig1).\n\n(a) ... ![Figure](asset:fig2)';
  assert.equal(samePlaceholders(before, 'New text ![x](asset:fig1) then ![](asset:FIG2)'), true);
  assert.equal(samePlaceholders(before, 'Only ![](asset:fig1)'), false);
  assert.equal(samePlaceholders(before, '![](asset:fig2) ![](asset:fig1)'), false);
  assert.equal(samePlaceholders('no figures', 'still none'), true);
  assert.equal(samePlaceholders('no figures', 'invented ![](asset:fig1)'), false);
});

test('repair replies lose fences and preambles', () => {
  assert.equal(cleanRepairReply('```markdown\n(a) Find $k$. [4]\n```'), '(a) Find $k$. [4]');
  assert.equal(cleanRepairReply("Here is the corrected transcription:\n(a) Find k."), '(a) Find k.');
  assert.equal(cleanRepairReply('  (a) Find k.  '), '(a) Find k.');
});

test('the repair prompt carries the issues and the current text', () => {
  const prompt = textRepairPrompt('Vector $a$', ['a has an extra component']);
  assert.match(prompt, /- a has an extra component/);
  assert.match(prompt, /CURRENT TRANSCRIPTION:\nVector \$a\$$/);
  assert.match(textRepairPrompt('x', []), /re-check the whole transcription/);
});
