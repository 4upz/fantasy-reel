import type { Page } from '@playwright/test'
import { test, expect } from '../../fixtures/league.fixture'
import { generateTestEmail } from '../../fixtures/test-data'
import { captureEmailBaseline, extractAuthLink, waitForNewEmail } from '../../helpers/email.helper'
import { mockOAuthRedirect } from '../../helpers/mock-oauth.helper'
import {
  deleteTestUser,
  generateJoinLink,
  getAdminClient,
  type TestUser,
} from '../../helpers/supabase.helper'

/**
 * A signed-out visitor who opens an invite link must come back to it, code
 * intact, after signing in or signing up.
 */

async function expectLoginKeeping(page: Page, joinPath: string): Promise<void> {
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 })
  expect(new URL(page.url()).searchParams.get('next')).toBe(joinPath)
}

async function expectAt(page: Page, path: string): Promise<void> {
  await page.waitForURL((url) => `${url.pathname}${url.search}` === path, { timeout: 30000 })
}

async function signIn(page: Page, user: TestUser): Promise<void> {
  await page.getByTestId('email-input').fill(user.email)
  await page.getByTestId('password-input').fill(user.password)
  await page.getByTestId('login-button').click()
}

async function joinWithTeam(page: Page, leagueId: string, teamName: string): Promise<void> {
  await page.getByTestId('team-name-input').fill(teamName)
  await page.getByTestId('join-league-button').click()
  await page.waitForURL(`/league/${leagueId}**`, { timeout: 15000 })
  await expect(page.getByText(teamName)).toBeVisible()
}

/** Follows an invite link to sign-up, submits the form and returns the emailed link. */
async function signUpFromInvite(page: Page, joinPath: string, email: string): Promise<string> {
  await page.goto(joinPath)
  await expectLoginKeeping(page, joinPath)
  await page.getByRole('link', { name: 'Sign up' }).click()
  await page.waitForURL((url) => url.pathname === '/signup')

  const baseline = await captureEmailBaseline(email)
  await page.getByTestId('display-name-input').fill('Invited User')
  await page.getByTestId('email-input').fill(email)
  await page.getByTestId('password-input').fill('SecurePassword123!')
  await page.locator('#confirmPassword').fill('SecurePassword123!')
  await page.getByTestId('signup-button').click()
  await expect(page.getByRole('heading', { name: /check your email/i })).toBeVisible({ timeout: 15000 })

  const link = extractAuthLink(await waitForNewEmail(email, baseline, 15000), 'confirm')
  expect(link).toBeTruthy()
  return link!
}

async function deleteUserByEmail(email: string): Promise<void> {
  const client = getAdminClient()
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 100 })
    if (error) throw error
    const user = data.users.find((candidate) => candidate.email === email)
    if (user) return deleteTestUser(user.id)
    if (data.users.length < 100) return
  }
}

test.describe('Invite links opened signed out', () => {
  test('signing in returns to the invite and joins @critical', async ({ page, testLeague, testUser }) => {
    const { joinCode } = await generateJoinLink(testLeague.id)
    const joinPath = `/join?code=${joinCode}`

    await page.goto(joinPath)
    await expectLoginKeeping(page, joinPath)
    await signIn(page, testUser)

    await expectAt(page, joinPath)
    await joinWithTeam(page, testLeague.id, 'Signed Out Team')
  })

  test('an invalid code still reports its error after signing in', async ({ page, testUser }) => {
    const joinPath = '/join?code=ZZZZZZZZ'

    await page.goto(joinPath)
    await expectLoginKeeping(page, joinPath)
    await signIn(page, testUser)

    await expectAt(page, joinPath)
    await page.getByTestId('join-league-button').click()
    await expect(page.getByTestId('form-error')).toBeVisible({ timeout: 10000 })
  })

  test('Google and Discord return to the invite from sign-in and sign-up', async ({ page }) => {
    const joinPath = '/join?code=ZZZZZZZZ'
    await mockOAuthRedirect(page)

    for (const authPage of ['/login', '/signup']) {
      for (const provider of ['google', 'discord']) {
        await page.goto(joinPath)
        await expectLoginKeeping(page, joinPath)
        if (authPage === '/signup') {
          await page.getByRole('link', { name: 'Sign up' }).click()
          await page.waitForURL((url) => url.pathname === '/signup')
        }

        const authorize = page.waitForRequest('**/auth/v1/authorize**')
        await page.getByTestId(`${provider}-login-button`).click()
        const redirectTo = new URL(new URL((await authorize).url()).searchParams.get('redirect_to')!)
        expect(redirectTo.pathname).toBe('/auth/callback')
        expect(redirectTo.searchParams.get('next')).toBe(joinPath)
      }
    }
  })

  test('a cancelled OAuth sign-in keeps the invite', async ({ page }) => {
    const joinPath = '/join?code=ZZZZZZZZ'
    await page.goto(`/auth/callback?error=access_denied&next=${encodeURIComponent(joinPath)}`)
    await expectLoginKeeping(page, joinPath)
  })

  test('/join without a code goes to plain login', async ({ page }) => {
    await page.goto('/join')
    await page.waitForURL('/login')
  })

  test.describe('signing up', () => {
    let email: string

    test.beforeEach(() => {
      email = generateTestEmail('invite-signup')
    })

    test.afterEach(async () => {
      await deleteUserByEmail(email)
    })

    test('confirming the email returns to the invite and joins @critical', async ({ page, testLeague }) => {
      const { joinCode } = await generateJoinLink(testLeague.id)
      const joinPath = `/join?code=${joinCode}`

      await page.goto(await signUpFromInvite(page, joinPath, email))

      await expectAt(page, joinPath)
      await joinWithTeam(page, testLeague.id, 'Brand New Team')
    })

    test('confirming in another browser keeps the invite for sign-in', async ({ page, browser }) => {
      const joinPath = '/join?code=ZZZZZZZZ'
      const link = await signUpFromInvite(page, joinPath, email)

      const otherContext = await browser.newContext()
      try {
        const other = await otherContext.newPage()
        await other.goto(link)
        await expectLoginKeeping(other, joinPath)
        await expect(other.getByTestId('link-notice')).toBeVisible()
      } finally {
        await otherContext.close()
      }
    })
  })
})
