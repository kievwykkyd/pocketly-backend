# Pocketly Full OTP Verification Integration Guide (Nuxt 4 → NestJS on Railway)

## Steps

### Step 1: Remove the hardcoded demo OTP constant
* **File:** `app/utils/otp.ts`
* **Location:** Replace lines 1–8
* **Action:** `REPLACE`

```ts
// One-time codes are generated, hashed, and verified by the backend (POST /auth/send-otp and POST /auth/verify-otp).
export const OTP_LENGTH = 6
export const OTP_RESEND_SECONDS = 30

export const isOtpShape = (code: string) => new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)
```

* **Verify:** `app/utils/otp.ts` no longer exports `DEMO_OTP`.

---

### Step 2: Add `sendOtp` and `verificationToken` to the API contract
* **File:** `app/services/api.ts`
* **Location:** Replace lines 36–66
* **Action:** `REPLACE`

```ts
// Cash-out: over the counter (cashier slip) from Main Balance or a pocket,
// or a bank transfer from Main Balance to someone's account at a partner bank
export interface CashOutInput {
  sourceId: string // 'main' or a pocket id (cashier only)
  amount: number
  mpin?: string // needed when "Ask for MPIN" is on
  verificationToken?: string // single-use OTP token from /auth/verify-otp (purpose: 'cash_out')
  bank?: { bankId: string, accountNo: string, accountName: string }
}
export interface TransferInput { accountNumber: string, amount: number, note?: string, mpin?: string }
export interface RegisterInput { fullName: string, mobile: string, email: string, mpin: string, verificationToken?: string }
export interface ProfileChanges { name?: string, email?: string }
export interface BankInput { name: string, code: string, fee: number, active: boolean }
export interface BankChanges { name?: string, fee?: number, active?: boolean }
export interface SupportInput { kind: 'close_account' | 'general', topic: SupportTopic, reference?: string, message: string }
// unavailable: the server has no support-request route yet, so the app shows the hotline instead
export type SupportResult = { ok: true, request: SupportRequest } | { ok: false, message: string, unavailable?: boolean }
// Requesting a fresh 6-digit OTP from the server (devCode is only present in non-SMS dev/staging mode)
export type SendOtpResult = { ok: true, cooldownSeconds: number, expiresInSeconds: number, devCode?: string } | LockableFailure
// A passed code comes back with a short-lived single-use verification token for the next step
export type OtpResult = { ok: true, token?: string } | LockableFailure
export interface ResetMpinInput { mobile: string, code: string, token?: string, newMpin: string }

export interface PocketlyApi {
  // ---- Session ----
  getSession(): Promise<SessionUser | null> // who is logged in (null when the session ended)
  login(mobile: string, mpin: string): Promise<LoginResult>
  logout(): Promise<void>
  register(input: RegisterInput): Promise<RegisterResult> // creates the account, then logs in
  changeMpin(currentMpin: string, newMpin: string): Promise<MpinActionResult>
  // Server-backed one-time codes (send -> verify -> single-use verification_token)
  sendOtp(mobile: string, purpose: OtpPurpose): Promise<SendOtpResult>
  verifyOtp(mobile: string, code: string, purpose: OtpPurpose): Promise<OtpResult>
  resetMpin(input: ResetMpinInput): Promise<ActionResult> // Forgot MPIN, after verifyOtp
```

* **Verify:** `PocketlyApi` includes `sendOtp`, and both `RegisterInput` and `CashOutInput` accept optional `verificationToken`.

---

### Step 3: Update imports and OTP error constants in the HTTP adapter
* **File:** `app/services/httpApi.ts`
* **Location:** Replace lines 1–35
* **Action:** `REPLACE`

```ts
import {
  ApiError, NETWORK_MESSAGE, SESSION_MESSAGE,
  type AccountSnapshot, type ActionResult, type CashOutInput, type CreatePocketInput, type CreateResult,
  type LockableFailure, type LoginResult, type MpinActionResult, type MpinReferenceResult, type PocketlyApi,
  type ProcessAction, type ProcessResult, type ProfileChanges, type ReferenceResult, type RegisterInput, type RegisterResult, type TransferInput,
  type UpdatePocketInput, type BankInput, type BankChanges, type OtpResult, type ResetMpinInput, type SendOtpResult, type SupportInput, type SupportResult
} from '~/services/api'
import {
  NO_CAP, errorText, friendly, listOf, mapAccount, mapBank, mapCashRequest, mapCashierSlip, mapHistoryRow, mapNotification,
  mapPocket, mapUser, num, rowOf, str, toE164, tokenExpiry, tokenRole, type MapContext, type Row,
  accountsFromSlips, mapAuditEntry, pageInfo, mapStanding, mapSupportRequest, statusInMessage
} from '~/services/mappers'
import type { AccountStanding, AccountStatus, AuditFilter, OtpPurpose, SessionUser, SupportStatus } from '~/types/models'
import { OTP_RESEND_SECONDS } from '~/utils/otp'
import { roleOfRow } from '~/utils/roles'

// The real backend (NestJS on Railway, OpenAPI at <apiBase>/docs).
// Sessions: POST /auth/login returns a short-lived access token (15 min) and sets an HTTP-only
// refresh cookie (7 days) that only POST /auth/refresh can read. The access token is kept in this
// module's memory only (never in a cookie or storage, so page scripts cannot leak it), and is
// renewed through the refresh cookie a little before it runs out, or after a reload.

export const LOGIN_FAILED = 'Incorrect mobile number or MPIN.'
export const WRONG_MPIN = 'Incorrect MPIN. Try again.'
export const TOO_MANY = 'Too many attempts.'
const GENERIC = 'Something went wrong. Please try again.'
export const NOT_STAFF = 'Only cashiers and admins can do this. Log in with a staff account.'
export const NOT_ADMIN = 'Only admins can do this. Log in with an admin account.'
export const ACCOUNT_NOT_FOUND = 'No account has that ID. Check it and try again.'
export const AUDIT_PAGE_SIZE = 20
export const WRONG_OTP = 'That code is not right. Check it and try again.'
export const OTP_EXPIRED = 'That code expired. Tap Resend to get a new one.'
export const SUPPORT_OFFLINE = 'Online support requests are not available yet. Call (02) 8888 7625 or email help@pocketly.example.'
export const RESET_OFFLINE = 'Resetting your MPIN in the app is not available yet. Visit any Pocketly cashier with a valid ID.'
export const SUPPORT_OFFLINE_ADMIN = 'The server has no support-request routes yet (GET /admin/support-requests). See BACKEND-INTEGRATION.md.'
export const SLIP_NOT_FOUND = 'No slip has that reference code. Check the code on the customer\'s screen.'
```

* **Verify:** `DEMO_OTP` is no longer imported in `app/services/httpApi.ts`, and `SendOtpResult`, `OTP_RESEND_SECONDS`, and `OTP_EXPIRED` are imported/defined cleanly.

---

### Step 4: Implement `sendOtp` and remove the demo fallback in `verifyOtp`
* **File:** `app/services/httpApi.ts`
* **Location:** Replace lines 281–320
* **Action:** `REPLACE`

```ts
  // ---- One-time codes ----
  // POST /auth/send-otp generates and dispatches a real 6-digit OTP; POST /auth/verify-otp verifies
  // it against PostgreSQL and issues a short-lived single-use verification_token.
  async function sendOtp(mobile: string, purpose: OtpPurpose): Promise<SendOtpResult> {
    const reply = await call('POST', '/auth/send-otp', {
      auth: purpose === 'cash_out',
      body: { phone_number: toE164(mobile), purpose }
    })
    if (reply.ok) {
      const data = rowOf(reply.body)
      const cooldownSeconds = num(data.cooldown_seconds) || OTP_RESEND_SECONDS
      const expiresInSeconds = num(data.expires_in_seconds) || 300
      const devCode = str(data.dev_code) || undefined
      return { ok: true, cooldownSeconds, expiresInSeconds, ...(devCode ? { devCode } : {}) }
    }
    if (reply.status === 409) {
      return { ok: false, message: 'That mobile number is already registered. Please log in instead.' }
    }
    if (reply.status === 423 || reply.status === 429) {
      const wait = reply.retryAfter ?? OTP_RESEND_SECONDS
      return {
        ok: false,
        message: friendly(errorText(reply.body), `Please wait ${wait} seconds before requesting a new code.`),
        retryAfterSeconds: wait
      }
    }
    return failure(reply, 'We could not send a verification code right now. Please try again.')
  }

  async function verifyOtp(mobile: string, code: string, purpose: OtpPurpose): Promise<OtpResult> {
    const tries = locks.otp
    if (lockLeft(tries.until) > 0) return lockedOut(tries.until)
    const reply = await call('POST', '/auth/verify-otp', {
      auth: purpose === 'cash_out', // sign-up and Forgot MPIN happen before logging in
      body: { phone_number: toE164(mobile), code, purpose }
    })

    if (reply.ok) {
      const data = rowOf(reply.body)
      const passed = data.valid === undefined && data.verified === undefined ? true : Boolean(data.valid ?? data.verified)
      const token = str(data.verification_token ?? data.otp_token ?? data.token) || undefined
      if (passed) {
        tries.fails = 0
        tries.until = 0
        saveLocks()
        return { ok: true, token }
      }
    } else if (reply.status === 423 || reply.status === 429) {
      tries.fails = 0
      tries.until = now() + (reply.retryAfter ?? LOCK_SECONDS) * 1000
      saveLocks()
      return {
        ok: false,
        message: friendly(errorText(reply.body), TOO_MANY),
        retryAfterSeconds: lockLeft(tries.until)
      }
    } else if (reply.status === 400 || reply.status === 401 || reply.status === 422) {
      const raw = errorText(reply.body)
      if (/expired|not requested/i.test(raw)) {
        return { ok: false, message: OTP_EXPIRED }
      }
    } else {
      return failure(reply)
    }

    tries.fails++
    if (tries.fails >= MAX_TRIES) {
      tries.fails = 0
      tries.until = now() + LOCK_SECONDS * 1000
    }
    saveLocks()
    return tries.until > now() ? lockedOut(tries.until) : { ok: false, message: WRONG_OTP }
  }
```

* **Verify:** `verifyOtp` never accepts `123456` locally on 404, surfaces expired-code prompts clearly, and `sendOtp` handles `200`, `409`, and `429` (`Retry-After`).

---

### Step 5: Wire `logout`, `register` (`verification_token`), and `sendOtp` in the returned API object
* **File:** `app/services/httpApi.ts`
* **Location:** Replace lines 388–420 (note: shifted downward by ~35 lines after Step 4; locate `async logout()` through `verifyOtp,`)
* **Action:** `REPLACE`

```ts
    async logout() {
      try {
        await call('POST', '/auth/logout', { auth: false })
      } finally {
        dropSession()
      }
    },

    async register(input: RegisterInput): Promise<RegisterResult> {
      const reply = await call('POST', '/auth/register', {
        auth: false,
        body: {
          full_name: input.fullName,
          phone_number: toE164(input.mobile),
          ...(input.email ? { email: input.email } : {}),
          mpin: input.mpin,
          ...(input.verificationToken ? { verification_token: input.verificationToken } : {})
        }
      })
      if (reply.status === 409) return { ok: false, message: 'That mobile number or email is already registered.' }
      if (!reply.ok) return failure(reply, 'We could not create your account. Please try again.')
      const session = await login(input.mobile, input.mpin)
      return session.ok ? session : { ok: false, message: 'Your account was created. Please log in.' }
    },

    changeMpin(currentMpin: string, newMpin: string): Promise<MpinActionResult> {
      return withMpin(
        true,
        () => call('PATCH', '/users/me', { mpin: true, body: { current_mpin: currentMpin, new_mpin: newMpin } }),
        () => ({ ok: true as const })
      )
    },

    sendOtp,
    verifyOtp,
```

* **Verify:** `httpApi` exposes `sendOtp`, sends `verification_token` on `POST /auth/register`, and calls `POST /auth/logout` when signing out.

---

### Step 6: Forward `verification_token` on cash-out slips and external bank transfers
* **File:** `app/services/httpApi.ts`
* **Location:** Replace lines 528–553 (locate `requestCashOut(input: CashOutInput)`)
* **Action:** `REPLACE`

```ts
    requestCashOut(input: CashOutInput): Promise<MpinReferenceResult> {
      const mpin = input.mpin ? { mpin: input.mpin } : {}
      const otp = input.verificationToken ? { verification_token: input.verificationToken } : {}
      const run = input.bank
        ? () => call('POST', '/external-transfers', {
            mpin: !!input.mpin,
            body: {
              partner_bank_id: input.bank!.bankId,
              recipient_account_no: input.bank!.accountNo,
              recipient_name: input.bank!.accountName,
              amount: input.amount,
              idempotency_key: uuid(),
              ...mpin,
              ...otp
            }
          })
        : () => call('POST', '/cash-requests', {
            mpin: !!input.mpin,
            body: {
              type: 'cash_out',
              amount: input.amount,
              ...(input.sourceId !== 'main' ? { pocket_id: input.sourceId } : {}),
              ...mpin,
              ...otp
            }
          })
      return withMpin(!!input.mpin, run, reply => ({ ok: true as const, reference: referenceOf(reply) }))
    },
```

* **Verify:** Both `POST /external-transfers` and `POST /cash-requests` include `verification_token` whenever `input.verificationToken` is present.

---

### Step 7: Expose `sendOtp` in the Auth store
* **File:** `app/stores/auth.ts`
* **Location:** Replace lines 77–111
* **Action:** `REPLACE`

```ts
  // Server-backed one-time codes (send, verify, and Forgot MPIN reset)
  const sendOtp = (mobile: string, purpose: OtpPurpose) => guard(() => api.sendOtp(mobile, purpose))
  const verifyOtp = (mobile: string, code: string, purpose: OtpPurpose) => guard(() => api.verifyOtp(mobile, code, purpose))
  const resetMpin = (input: ResetMpinInput) => guard(() => api.resetMpin(input))

  function startSession(newUser: SessionUser) {
    user.value = newUser
    lastMobile.value = newUser.mobile
  }

  // After a name change on Personal Information
  function setName(name: string) {
    if (user.value) user.value = { ...user.value, name }
  }

  // Forget everything locally (the server session is already gone or being ended)
  function clear() {
    user.value = null
    useAccountStore().clear()
    useCashierStore().clear()
    useAdminStore().clear()
    useSupportStore().clear()
  }

  async function logout(reason?: 'idle' | 'expired') {
    try {
      await api.logout()
    } catch (e) {
      if (!(e instanceof ApiError)) throw e // still log out locally when offline
    }
    clear() // the remembered number stays, only the session ends
    await navigateTo(reason ? { path: '/login', query: { reason } } : '/login')
  }

  return { user, lastMobile, isLoggedIn, role, sessionChecked, ensureSession, login, register, changeMpin, startSession, setName, clear, logout, sendOtp, verifyOtp, resetMpin }
})
```

* **Verify:** `useAuthStore()` exposes `sendOtp`, `verifyOtp`, and `resetMpin` with no TypeScript errors.

---

### Step 8: Update `OtpVerify.vue` to send real OTPs on mount & resend and remove the hardcoded demo banner
* **File:** `app/components/features/OtpVerify.vue`
* **Location:** Replace lines 1–157
* **Action:** `REPLACE`

```vue
<script setup lang="ts">
import { useAuthStore } from '~/stores/auth'
import type { OtpPurpose } from '~/types/models'

// Shared 6-digit OTP verification step for Create Account (register), Forgot MPIN (forgot_mpin),
// and Cash-Out / Bank Transfer (cash_out). Calls POST /auth/send-otp on mount and on Resend,
// then verifies via POST /auth/verify-otp and emits the single-use verification_token.
const props = defineProps<{
  mobile: string // 10 digits
  purpose: OtpPurpose
  heading: string
  text?: string
}>()
const emit = defineEmits<{ verified: [token: string | undefined, code: string] }>()

const auth = useAuthStore()

const loading = ref(false)
const sending = ref(false)
const message = ref('')
const isError = ref(false)
const lockLeft = ref(0)
const resendLeft = ref(0)
const devCode = ref('')
const locked = computed(() => lockLeft.value > 0)

const { pin: code, pressed, addDigit, deleteDigit, reset } = usePinInput({
  length: OTP_LENGTH,
  disabled: () => loading.value || sending.value || locked.value,
  onComplete: () => submit()
})

const masked = computed(() => `+63 ${props.mobile.slice(0, 3)} ••• ${props.mobile.slice(6)}`)
const statusText = computed(() => (locked.value ? `Too many wrong codes. Try again in ${lockLeft.value} seconds.` : message.value))

function say(text: string, error = false) {
  message.value = text
  isError.value = error
}

watch(code, (v) => {
  if (v && isError.value && !locked.value) say('')
})

async function requestCode(isResend = false) {
  if (sending.value || !props.mobile) return
  sending.value = true
  if (isResend) {
    reset()
    say('Sending a new code…')
  }
  const result = await auth.sendOtp(props.mobile, props.purpose)
  sending.value = false

  if (result.ok) {
    resendLeft.value = result.cooldownSeconds || OTP_RESEND_SECONDS
    devCode.value = result.devCode ?? ''
    say(isResend ? 'A new 6-digit code was sent.' : '')
    return
  }

  if ('retryAfterSeconds' in result && result.retryAfterSeconds) {
    resendLeft.value = result.retryAfterSeconds
  }
  say(result.message, true)
}

async function submit() {
  if (loading.value || sending.value || locked.value) return
  if (!isOtpShape(code.value)) {
    say(`Enter the ${OTP_LENGTH}-digit code.`, true)
    return
  }
  loading.value = true
  const result = await auth.verifyOtp(props.mobile, code.value, props.purpose)
  if (result.ok) {
    say('Code accepted.')
    emit('verified', result.token, code.value)
    return // the page moves on; keep the keypad disabled
  }
  loading.value = false
  reset()
  if ('retryAfterSeconds' in result && result.retryAfterSeconds) {
    lockLeft.value = result.retryAfterSeconds
    say('', true)
  } else {
    say(result.message, true)
  }
}

async function resend() {
  if (resendLeft.value > 0 || locked.value || sending.value) return
  await requestCode(true)
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    if (resendLeft.value > 0) resendLeft.value--
    if (lockLeft.value > 0 && --lockLeft.value === 0) say('')
  }, 1000)
  void requestCode(false)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="flex flex-1 flex-col">
    <h1 class="mt-8.75 pl-8.25 pr-7 text-[25px] font-semibold text-brand-900 lg:text-[32px]">
      {{ heading }}
    </h1>
    <p class="mt-2.25 pl-9 pr-7 text-[11px] text-black/60 lg:text-sm">
      {{ text || 'Enter the 6-digit code sent to' }}
      <strong class="font-bold text-black">{{ masked }}</strong><span class="text-black">.</span>
    </p>

    <!-- Shown ONLY when the backend explicitly returns dev_code in non-SMS dev/staging mode -->
    <p
      v-if="devCode"
      class="mx-7 mt-3 flex items-center gap-2 rounded-[12px] bg-[#fff4db] px-3.5 py-2 text-[10px] text-[#6b4300] lg:text-xs"
      data-testid="otp-dev-code"
    >
      <UIcon
        name="i-lucide-shield-alert"
        class="size-4 shrink-0"
        aria-hidden="true"
      />
      <span>Dev mode (console SMS): your generated code is <strong class="font-mono">{{ devCode }}</strong>.</span>
    </p>

    <FeaturesOtpBoxes
      :value="code"
      :length="OTP_LENGTH"
      :invalid="isError || locked"
      class="mt-6"
    />

    <div class="mt-4 flex items-center justify-between pl-7 pr-6.25 text-[10px] lg:text-xs">
      <p class="text-black/60">
        {{
          sending
            ? 'Sending code…'
            : resendLeft > 0
              ? `Resend code in 0:${String(resendLeft).padStart(2, '0')}`
              : 'You can ask for a new code now.'
        }}
      </p>
      <button
        type="button"
        :disabled="resendLeft > 0 || locked || sending"
        class="rounded font-semibold text-black underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-40"
        @click="resend"
      >
        {{ sending ? 'Sending…' : 'Resend' }}
      </button>
    </div>

    <p
      class="mt-3 min-h-4 px-7 text-[10px] font-medium lg:text-xs"
      :class="isError || locked ? 'text-[#b3261e]' : 'text-black/60'"
      aria-live="assertive"
      aria-atomic="true"
    >
      {{ statusText }}
    </p>

    <div class="mt-6 px-8.75">
      <FeaturesPinKeypad
        :disabled="locked || loading || sending"
        :pressed="pressed"
        @digit="addDigit"
        @delete="deleteDigit"
      />
    </div>

    <div class="mt-auto px-14.5 pb-12 pt-8 lg:mt-0 lg:pb-0 lg:pt-8">
      <button
        type="button"
        :disabled="loading || sending || locked"
        :aria-busy="loading"
        class="flex h-11.5 w-full items-center justify-center rounded-[10px] bg-[linear-gradient(90deg,#0b153b_0%,#153a6e_66.346%)] text-[12px] font-bold text-white hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 lg:h-12 lg:text-sm"
        @click="submit"
      >
        {{ loading ? 'Checking…' : 'Verify code' }}
      </button>
    </div>
  </div>
</template>
```

* **Verify:** Opening `/register/verify`, `/forgot-mpin/verify`, or `/cash-out/verify` immediately sends `POST /api/auth/send-otp` in the Network tab; the hardcoded `123456` demo hint is gone; clicking **Resend** after the countdown sends a new `POST /api/auth/send-otp`.

---

### Step 9: Store `verificationToken` in the Registration store
* **File:** `app/stores/registration.ts`
* **Location:** Replace lines 1–60
* **Action:** `REPLACE`

```ts
import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useRegistrationStore = defineStore('registration', () => {
  const fullName = ref('')
  const mobile = ref('') // 10 digits after +63
  const email = ref('')
  const verified = ref(false) // the mobile number passed the one-time code step
  const verificationToken = ref('') // single-use token from POST /auth/verify-otp
  const mpinSet = ref(false) // only a yes/no flag, the MPIN itself is never kept here
  const dailyCap = ref<number | null>(null) // pesos; null = no cap
  const capDecided = ref(false)

  function setDetails(d: { fullName: string, mobile: string, email: string }) {
    fullName.value = d.fullName
    mobile.value = d.mobile
    email.value = d.email
    verified.value = false
    verificationToken.value = ''
    mpinSet.value = false
    dailyCap.value = null
    capDecided.value = false
  }

  function setVerified(token = '') {
    verified.value = true
    verificationToken.value = token
  }

  function setMpinSet() {
    mpinSet.value = true
  }

  function setDailyCap(cap: number | null) {
    dailyCap.value = cap
    capDecided.value = true
  }

  function reset() {
    fullName.value = ''
    mobile.value = ''
    email.value = ''
    verified.value = false
    verificationToken.value = ''
    mpinSet.value = false
    dailyCap.value = null
    capDecided.value = false
  }

  return {
    fullName,
    mobile,
    email,
    verified,
    verificationToken,
    mpinSet,
    dailyCap,
    capDecided,
    setDetails,
    setVerified,
    setMpinSet,
    setDailyCap,
    reset
  }
})
```

* **Verify:** `useRegistrationStore()` exposes `verificationToken` and clears it on `setDetails()` and `reset()`.

---

### Step 10: Save `verificationToken` on registration OTP verification
* **File:** `app/pages/register/verify.vue`
* **Location:** Replace lines 1–38
* **Action:** `REPLACE`

```vue
<script setup lang="ts">
import { useRegistrationStore } from '~/stores/registration'

// Sign-up step 2: prove the mobile number with a server-issued 6-digit OTP
definePageMeta({
  layout: 'auth',
  // No number yet (for example the page was refreshed): start from Create Account
  middleware: () => {
    if (!useRegistrationStore().mobile) return navigateTo('/register')
  }
})
useHead({ title: 'Verify your number' })

const registration = useRegistrationStore()

async function onVerified(token: string | undefined) {
  registration.setVerified(token ?? '')
  await navigateTo('/register/mpin')
}
</script>

<template>
  <div class="flex min-h-dvh w-full flex-col lg:min-h-0 lg:max-w-115 lg:py-12">
    <FeaturesAuthStepHeader
      title="Verify"
      :step="2"
      :total="5"
      back-to="/register"
      back-label="Back to create account"
    />
    <FeaturesOtpVerify
      :mobile="registration.mobile"
      purpose="register"
      heading="Verify your number"
      @verified="onVerified"
    />
  </div>
</template>
```

* **Verify:** After verifying the registration OTP, `registration.verificationToken` contains the JWT returned by `POST /api/auth/verify-otp`.

---

### Step 11: Forward `verificationToken` when creating the account
* **File:** `app/pages/register/confirm-mpin.vue`
* **Location:** Replace lines 32–40
* **Action:** `REPLACE`

```ts
  if (draft.matches(pin)) {
    // The server creates the account; the MPIN is sent once and not kept
    const result = await auth.register({
      fullName: registration.fullName,
      mobile: registration.mobile,
      email: registration.email,
      mpin: pin,
      verificationToken: registration.verificationToken || undefined
    })
```

* **Verify:** Completing registration sends `verification_token` in the `POST /api/auth/register` body and returns `201 Created`.

---

### Step 12: Store `otpToken` in the Cash-Out draft composable
* **File:** `app/composables/useCashOutDraft.ts`
* **Location:** Replace lines 1–12
* **Action:** `REPLACE`

```ts
export interface CashOutDraft {
  sourceId: string // 'main' or a pocket id (bank transfers: always 'main')
  amount: number
  bankId: string // '' for a cashier cash-out
  accountNo: string // bank transfers: the recipient's account number at that bank
  accountName: string // bank transfers: the name on that account
  otpVerified: boolean // the one-time code step passed for this cash-out
  otpToken: string // single-use verification_token returned by POST /auth/verify-otp
}

export const emptyCashOutDraft = (): CashOutDraft => ({ sourceId: '', amount: 0, bankId: '', accountNo: '', accountName: '', otpVerified: false, otpToken: '' })

export const useCashOutDraft = () => useState<CashOutDraft>('cash-out-draft', emptyCashOutDraft)
```

* **Verify:** `CashOutDraft` includes `otpToken: string` initialized to `''`.

---

### Step 13: Clear `otpToken` when changing the cash-out amount
* **File:** `app/pages/cash-out/amount.vue`
* **Location:** Replace lines 82–86
* **Action:** `REPLACE`

```ts
  draft.value.amount = amount.value
  draft.value.otpVerified = false // a new amount needs a new code
  draft.value.otpToken = ''
  await navigateTo('/cash-out/verify')
}
```

* **Verify:** Changing the cash-out amount forces a fresh OTP before confirming.

---

### Step 14: Save `otpToken` on cash-out OTP verification
* **File:** `app/pages/cash-out/verify.vue`
* **Location:** Replace lines 1–43
* **Action:** `REPLACE`

```vue
<script setup lang="ts">
import { useAuthStore } from '~/stores/auth'

// Cash-out and bank transfer, step 3 of 4: verify a server-issued 6-digit OTP before money leaves.
// Confirm (step 4) will not open until this passes.
definePageMeta({
  layout: 'focus',
  middleware: () => {
    const d = useCashOutDraft().value
    if (!d.sourceId || d.amount <= 0) return navigateTo('/cash-out')
  }
})
useHead({ title: 'Cash-out · Code' })

const auth = useAuthStore()
const { draft, title, fee } = useCashOutMode()

async function onVerified(token: string | undefined) {
  draft.value.otpVerified = true
  draft.value.otpToken = token ?? ''
  await navigateTo('/cash-out/confirm')
}
</script>

<template>
  <div class="flex flex-1 flex-col">
    <div class="pt-3">
      <FeaturesScreenHeader
        :title="title"
        back-to="/cash-out/amount"
        back-label="Back to the amount"
      >
        <span class="mr-2 text-[10px] font-medium text-[#123a63]">Step 3 of 4</span>
      </FeaturesScreenHeader>
    </div>
    <FeaturesOtpVerify
      :mobile="auth.user?.mobile ?? ''"
      purpose="cash_out"
      heading="Confirm it is you"
      :text="`To take out ${formatPesoExact(draft.amount + fee)}, enter the 6-digit code sent to`"
      @verified="onVerified"
    />
  </div>
</template>
```

* **Verify:** Completing step 3 stores `draft.value.otpToken` and navigates to `/cash-out/confirm`.

---

### Step 15: Forward `verificationToken` when submitting cash-out or bank transfer
* **File:** `app/pages/cash-out/confirm.vue`
* **Location:** Replace lines 38–55
* **Action:** `REPLACE`

```ts
// The MPIN (when asked for) and single-use OTP token go to the server inside the cash-out request itself
async function submit(mpin?: string) {
  busy.value = true
  const d = draft.value
  const result = await run(() => account.requestCashOut({
    sourceId: d.sourceId,
    amount: d.amount,
    mpin,
    verificationToken: d.otpToken || undefined,
    bank: d.bankId ? { bankId: d.bankId, accountNo: d.accountNo, accountName: d.accountName } : undefined
  }))
  if (!result) {
    reset()
    busy.value = false
    return
  }
  draft.value = emptyCashOutDraft()
  await navigateTo(`/cash-out/${encodeURIComponent(result.reference)}`)
}
```

* **Verify:** Confirming an OTC cash-out sends `verification_token` to `POST /api/cash-requests`, and confirming a bank transfer sends `verification_token` to `POST /api/external-transfers`. Mistyping the MPIN still allows retrying MPIN without losing the verified OTP token.

---

### Step 16: Update Forgot MPIN verify comment (token wiring already complete)
* **File:** `app/pages/forgot-mpin/verify.vue`
* **Location:** Replace lines 1–17
* **Action:** `REPLACE`

```vue
<script setup lang="ts">
// Forgot MPIN, step 2 of 3: verify the server-issued 6-digit OTP and store its verification_token
definePageMeta({
  layout: 'auth',
  middleware: () => {
    if (!useForgotMpin().value.mobile) return navigateTo('/forgot-mpin')
  }
})
useHead({ title: 'Forgot MPIN · Code' })

const state = useForgotMpin()

async function onVerified(token: string | undefined, code: string) {
  state.value = { ...state.value, code, token: token ?? '' }
  await navigateTo('/forgot-mpin/new')
}
</script>
```

* **Verify:** `/forgot-mpin` -> `/forgot-mpin/verify` -> `/forgot-mpin/new` sends `POST /api/auth/send-otp`, verifies via `POST /api/auth/verify-otp`, and submits `{ phone_number, code, verification_token, new_mpin }` to `POST /api/auth/reset-mpin`.

---

### Step 17: Update the OTP unit tests for `send-otp` and server-backed `verify-otp`
* **File:** `tests/accountCare.test.ts`
* **Location:** Replace lines 67–100
* **Action:** `REPLACE`

```ts
describe('one-time codes', () => {
  it('requests a code via POST /auth/send-otp and honors 429 cooldown Retry-After', async () => {
    const { api, server } = backend((req) => {
      if (req.path === '/auth/send-otp') {
        if (server.sent.filter(s => s.path === '/auth/send-otp').length === 1) {
          return { body: wrap({ sent: true, cooldown_seconds: 30, expires_in_seconds: 300, dev_code: '482913' }) }
        }
        return { status: 429, headers: { 'Retry-After': '25' }, body: problem(429, 'Please wait 25 seconds.') }
      }
      return undefined
    })
    expect(await api.sendOtp('9171234567', 'register')).toEqual({ ok: true, cooldownSeconds: 30, expiresInSeconds: 300, devCode: '482913' })
    expect(server.sent.at(-1)!.body).toEqual({ phone_number: '+639171234567', purpose: 'register' })
    expect(await api.sendOtp('9171234567', 'register')).toMatchObject({ ok: false, retryAfterSeconds: 25 })
  })
  it('verifies strictly on the server (no demo fallback), locks on 429, and returns verification_token', async () => {
    const { api } = backend((req) => {
      if (req.path === '/auth/verify-otp') {
        if (req.body?.code === '654321') return { body: wrap({ verified: true, verification_token: 'vt-1' }) }
        if (req.body?.code === '999999') return { status: 429, headers: { 'Retry-After': '30' }, body: problem(429, 'Too many attempts.') }
        return { status: 400, body: problem(400, 'Invalid verification code.') }
      }
      return undefined
    })
    expect(await api.verifyOtp('9171234567', '123456', 'forgot_mpin')).toEqual({ ok: false, message: WRONG_OTP })
    expect(await api.verifyOtp('9171234567', '654321', 'forgot_mpin')).toEqual({ ok: true, token: 'vt-1' })
    expect(await api.verifyOtp('9171234567', '999999', 'forgot_mpin')).toMatchObject({ ok: false, message: TOO_MANY, retryAfterSeconds: 30 })
  })
  it('says honestly when the MPIN reset route is missing', async () => {
    const { api } = backend()
    expect(await api.resetMpin({ mobile: '9171234567', code: '482913', newMpin: '2580' })).toEqual({ ok: false, message: RESET_OFFLINE })
  })
  it('sends the reset with the code and token', async () => {
    const { api, server } = backend(req => (req.path === '/auth/reset-mpin' ? { body: wrap({ ok: true }) } : undefined))
    expect(await api.resetMpin({ mobile: '9171234567', code: '482913', token: 'vt-1', newMpin: '2580' })).toEqual({ ok: true })
    expect(server.sent.at(-1)!.body).toEqual({ phone_number: '+639171234567', code: '482913', verification_token: 'vt-1', new_mpin: '2580' })
  })
})
```

* **Verify:** Run `pnpm test`, `pnpm typecheck`, and `pnpm lint` (or `npm test && npm run typecheck && npm run lint`); all unit tests, typechecks, and lint checks exit with zero errors.

---
