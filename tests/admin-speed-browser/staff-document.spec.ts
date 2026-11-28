import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';
import { test, expect } from '../isolated-browser';

test('staff pages hydrate under CSP and a second tab signs out with the first', async ({page, context}) => {
  const database = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (database.hostname !== '127.0.0.1' || !database.pathname.endsWith('_test')) throw Error('Local test database required');
  const db = new PrismaClient({datasourceUrl: database.href});
  const id = randomUUID(), email = `staff-${id}@lowwin.test`, password = 'Local-staff-document-test-1234';
  const violations: string[] = [];
  const recordViolation = (message: {text(): string}) => {
    if (/violates.*Content Security Policy|Refused to execute.*script/i.test(message.text())) violations.push(message.text());
  };
  page.on('console', recordViolation);
  await page.setViewportSize({width: 1280, height: 900});
  try {
    await db.user.create({data: {id, email, name:'Fixture staff', emailVerified:true, role:'admin'}});
    await db.account.create({data: {id:randomUUID(), userId:id, accountId:id, providerId:'credential', password:await hashPassword(password)}});
    const response = await page.goto('/admin/login');
    expect(response?.headers()['content-security-policy']).toContain("'strict-dynamic'");
    expect(response?.headers()['x-frame-options']).toBe('DENY');
    await page.getByLabel('Email', {exact:true}).fill(email);
    await page.getByLabel('Password', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Sign in', exact:true}).click();
    await expect(page.getByRole('heading', {name:'Overview', exact:true})).toBeVisible();
    const sibling = await context.newPage();
    sibling.on('console', recordViolation);
    await sibling.goto('/admin/profile');
    await expect(sibling.getByText(email, {exact:true}).first()).toBeVisible();
    await page.getByRole('button', {name:'Sign out', exact:true}).click();
    await expect(sibling.getByRole('button', {name:'Sign in', exact:true})).toBeEnabled();
    await expect(sibling.getByText(email, {exact:true})).toHaveCount(0);
    expect(violations).toEqual([]);
  } finally {
    await db.$disconnect();
  }
});
