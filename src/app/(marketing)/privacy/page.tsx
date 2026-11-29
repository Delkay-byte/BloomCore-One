import Link from "next/link";
import { PageHero, Section, SectionHeading } from "@/components/marketing/Sections";
import {
  BUSINESS_LOGIN_PATH,
  COMPANY_NAME,
  COMPANY_REGISTRATION_NUMBER,
  PRODUCT_NAME,
} from "@/lib/site";
import { pageMetadata } from "@/lib/metadata";
import {
  BLOOMCORE_PRIVACY_EMAIL,
  renderPublicPrivacyAddendum,
} from "@/lib/risk-intelligence/legal-instruments";
import { getRiskOrganisationConfig } from "@/lib/risk-intelligence/organisation-profile";
import { CUSTOMER_PRIVACY_NOTICE } from "@/lib/legal/customer-privacy-notice";

export const metadata = pageMetadata({
  path: "/privacy",
  title: "Privacy",
  description: `What ${PRODUCT_NAME} collects, why it is collected, and how business and enquiry information is handled.`,
});

/**
 * Public privacy notice.
 *
 * It describes how the deployed system actually behaves: no analytics, no
 * advertising, no data sale. The owner-approved privacy contact is published
 * exactly; no invented address, DPO or representative is implied. Section
 * numbers of the Data Protection Act are deliberately avoided here: the
 * rights are described in plain language, and the contractual instruments
 * carry the legal citations for qualified review.
 */
export const dynamic = "force-dynamic";

export default async function PrivacyPage() {
  const config = await getRiskOrganisationConfig();
  const publicEmail = config.legal.contactEmail.includes("@")
    ? config.legal.contactEmail
    : BLOOMCORE_PRIVACY_EMAIL;

  return (
    <>
      <PageHero
        eyebrow="Privacy"
        title="Privacy notice"
        lead={`What ${PRODUCT_NAME} collects, why, and who can see it.`}
      />

      <Section tone="white">
        <div className="max-w-3xl space-y-8">
          <p className="text-sm text-slate-500">
            Notice version {CUSTOMER_PRIVACY_NOTICE.version}. A customer who confirms
            receipt of this version is recorded against that exact version; a later
            version requires a fresh confirmation.
          </p>
          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">Who operates MaaCash</h2>
            <p>
              {COMPANY_NAME}, Business Registration Number{" "}
              {COMPANY_REGISTRATION_NUMBER}, builds and operates {PRODUCT_NAME}.
            </p>
            <p>
              In everyday terms: we provide the tool. Your business uses it to run
              its own daily work — and the records your staff enter belong to your
              business, not to us.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Who is responsible for business records
            </h2>
            <p>
              Each business that uses the platform is responsible for the records
              its own staff enter, and for telling its own staff and customers how
              their information is used. {COMPANY_NAME} looks after the platform
              itself: keeping it running, secure and available, and following your
              instructions when handling those records.
            </p>
            <p>
              For the platform&rsquo;s own records — accounts, security events and
              the information on this page — {COMPANY_NAME} is responsible. For
              the Shared Agent Risk Intelligence programme described below, the
              participating business and {COMPANY_NAME} are responsible together
              for the parts each of us controls.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Information collected when you request an account
            </h2>
            <p>
              The account enquiry form on the pricing page asks for your business
              name, the name of the person we should contact, a Ghana phone
              number, an email address, an optional number of locations,
              an optional package preference, and anything you choose to write in
              the message box.
            </p>
            <p>
              <strong className="font-semibold text-ink-deep">Why we need it:</strong>{" "}
              to review your request and contact you about setting up your business
              on {PRODUCT_NAME}. Submitting the form does not create an account, a
              login or a subscription, and it does not take a payment.
            </p>
            <p>
              <strong className="font-semibold text-ink-deep">Who sees it:</strong>{" "}
              only the platform operators who review enquiries. Enquiries are kept
              while we follow up on the request. They are not used for advertising
              and are not sold.
            </p>
            <p>
              The form is protected by Cloudflare Turnstile, which checks that the
              submission comes from a person rather than an automated script. The
              challenge is answered by Cloudflare in your browser.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Information stored when a business uses MaaCash
            </h2>
            <ul className="space-y-2">
              <li>
                <strong className="font-semibold text-ink-deep">Account details</strong> —
                name, email address, telephone number where supplied, role, status,
                and a one-way password hash. Passwords themselves are never stored.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Business records</strong> —
                locations, staff assignments, customers, Susu accounts and cycles,
                contributions and their allocations, withdrawals, collector
                assignments and remittances, mobile money daily accounts,
                commission, expenses and reconciliation entries.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Device records</strong> —
                which device is enrolled to which staff account, when it was
                enrolled, and its status.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Activity records</strong> —
                sign-in, security and administrative events, and the audit entries
                written when records are created or changed, including who did it
                and when.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Zeli usage</strong> —
                how many Zeli requests a business has used in the current month.
              </li>
            </ul>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Why the information is used
            </h2>
            <ul className="space-y-2">
              <li>
                <strong className="font-semibold text-ink-deep">To run your business records</strong> —
                daily accounts, contributions, withdrawals, remittances,
                commissions and reconciliation cannot work without them.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">To keep accounts secure</strong> —
                checking who signed in, requiring a second verification step,
                locking out repeated wrong passwords, and recording what changed
                so a mistake can be traced and corrected.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">To manage the service</strong> —
                account setup, support, and telling you about security or
                billing events that affect your business.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">To bill correctly</strong> —
                knowing which package a business holds, when it ends and whether
                a payment was confirmed.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">To answer with Zeli</strong> —
                only where the assistant is switched on, and only the limited
                summary described below.
              </li>
            </ul>
            <p>
              We do not use business or customer information for advertising, we
              do not sell it, and we do not use it to make automated decisions
              about your staff or customers.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Who can access the information
            </h2>
            <ul className="space-y-2">
              <li>
                <strong className="font-semibold text-ink-deep">Your own business</strong> —
                records entered for one business are visible only to that
                business. Each role sees only what its permissions allow, and one
                branch cannot see another branch&rsquo;s records unless it is meant
                to.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Platform operators</strong> —
                the people who administer and support MaaCash, limited to what
                their role requires, with their access logged.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Service providers</strong> —
                the companies described under &ldquo;Services used to run the
                platform&rdquo;, acting on our instructions.
              </li>
            </ul>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">How information is protected</h2>
            <p>
              Passwords are stored only as one-way hashes — nobody inside or
              outside the company can read them. Access to business records
              requires a signed-in account with the right role, and sensitive
              actions can require a second verification step. Every change to
              records is written to an audit trail that shows who did what and
              when. Information is encrypted in transit between your browser and
              the platform. Our own staff access is limited, logged, and used only
              to run and support the service.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Services used to run the platform
            </h2>
            <p>
              We use a small number of companies to run the service. Each of them
              processes information only on our instructions:
            </p>
            <ul className="space-y-2">
              <li>
                <strong className="font-semibold text-ink-deep">Hosting and database</strong>{" "}
                — the application and its database run with cloud providers.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Email</strong> — account
                verification, security and billing emails are sent through an email
                delivery provider.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Payments</strong> —
                package subscriptions are processed by Paystack, the payment
                company. Paystack handles the payment; MaaCash never sees or
                stores your card details.
              </li>
              <li>
                <strong className="font-semibold text-ink-deep">Bot protection</strong> —
                Cloudflare Turnstile checks that form submissions come from people.
              </li>
            </ul>
            <p>
              We do not sell business or customer data, and we do not use it for
              advertising.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Where information is processed
            </h2>
            <p>
              The platform&rsquo;s servers and database are located outside Ghana
              (with our cloud providers in the United States), and some of the
              services above also process information outside Ghana. Where that
              happens we require those providers to protect the information under
              written terms, and we keep the countries involved in our processing
              records, as Ghana&rsquo;s Data Protection Act, 2012 (Act 843)
              requires.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">Cookies, sessions and device storage</h2>
            <p>
              Signing in does not rely on a cookie that stays in your browser.
              Each tab is given a short-lived session token that is held in the
              browser&rsquo;s working memory and sent only with that tab&rsquo;s own
              requests. It is tied to one workspace — business administrator,
              worker, collector or customer — so a session for one role cannot be
              used as another. It is not written to disk, it expires on its own,
              and it cannot be reused after the tab closes.
            </p>
            <p>
              Signing out revokes the session on the server, and sessions also end
              after inactivity and at fixed limits set for the deployment. The
              only cookies the platform may set are short-lived, security-related
              ones used during the platform administrator sign-in handshake; they
              are removed when that flow finishes. There is no advertising or
              analytics cookie.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Offline collection and synchronization
            </h2>
            <p>
              Where a business enables offline capture, records entered on an
              enrolled device are held in that device&rsquo;s browser storage until
              they are sent to the platform. Removing the application data from
              the device removes those unsent records, which is why staff are
              asked to sync before uninstalling or clearing browser data.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">Zeli, the built-in assistant</h2>
            <p>
              Zeli answers questions about a business&rsquo;s own records. Zeli is
              switched on only where BloomCore has configured an external AI
              provider for the deployment; where no provider is configured the
              feature is unavailable and nothing is sent.
            </p>
            <p>
              Where it is switched on, Zeli sends a tightly limited summary — the
              numbers and figures needed to answer the question — to that external
              provider, which may process it outside Ghana, so that it can compose
              the answer. It does not send conversations, names, customer records,
              exact document contents, dates, identifiers or the text you type.
              Zeli can read and explain; it cannot post, move, reverse or delete
              money, and nothing it says changes a record on its own. Access is
              controlled by the business&rsquo;s own administrators.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Shared Agent Risk Intelligence
            </h2>
            <p>
              This addendum applies when a business joins the Shared Agent Risk
              Intelligence programme — a separate, more sensitive feature that is
              switched off unless a business deliberately joins. In everyday
              terms: participating businesses share limited, coded warnings about
              serious reconciliation problems, so that a person who caused
              repeated losses at one business cannot simply join another
              participating business and repeat them. The information is
              pseudonymised (the person is represented by a code, not a name),
              many independent businesses must participate before anything is
              shared, signals expire and are scrubbed after the applicable
              period, and every disclosure is logged.
            </p>
            <p>
              <strong className="font-semibold text-ink-deep">What a risk signal is not:</strong>{" "}
              it is not proof of theft, fraud or misconduct, and neither the
              system nor any single business may use it to automatically decide
              that someone should be dismissed, suspended or refused work. A
              person can challenge a signal, ask for human review, and have a
              fair opportunity to respond — the safeguards below are binding on
              every participating business.
            </p>
            <p>
              The public addendum below is written in plain language and forms part
              of this notice. The fuller contractual instruments that a
              participating business signs are separate documents; the addendum
              states the joint responsibilities, the protections and the retention
              rules that govern the programme.
            </p>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-line bg-surface p-4 font-sans text-sm leading-relaxed text-ink">
              {renderPublicPrivacyAddendum(config.legal, config.infrastructure)}
            </pre>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Retention and deletion
            </h2>
            <p>
              The business that owns operational records decides how long it needs
              them, because retention requirements differ between businesses.
              Financial and business records are generally kept for six years
              after the end of the relationship, which matches the limitation
              period for contract claims in Ghana under the Limitation Act, 1972
              (NRCD 54); where another law requires a longer period, the longer
              period applies.
            </p>
            <p>
              Platform records such as security events and audit entries are kept
              for the period configured for the deployment, and account and
              billing records are kept while the account exists and for the period
              above. An ended or restricted subscription never deletes business
              records, customers or financial history. When information is deleted
              at a business&rsquo;s request or under its instructions, it is deleted
              for good; restriction pending renewal never becomes deletion.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">Your privacy rights</h2>
            <p>
              Under Ghana&rsquo;s Data Protection Act, 2012 (Act 843), you can ask
              to see the personal information held about you, ask for corrections,
              ask for it to be blocked or erased, and object to processing on
              reasonable grounds. You can also complain to the Data Protection
              Commission through its published channels.
            </p>
            <p>
              Requests about day-to-day business records should first be made to
              the business whose records they are — for example, a collector
              contacts their own employer, and an employer corrects the record in
              MaaCash. Requests about the platform&rsquo;s own records, and any
              question about this notice, can be sent using the contact details at
              the end of this page.
            </p>
            <p>
              <strong className="font-semibold text-ink-deep">Our response targets:</strong>{" "}
              we acknowledge requests within 3 business days (excluding weekends
              and gazetted Ghana public holidays) and resolve them within 21
              calendar days, with at most one reasoned 14-day extension. These
              are our service commitments, not statutory deadlines. Exercising a
              right will not by itself affect your account, employment or access
              to the service.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">
              Contact information and complaints
            </h2>
            <p>
              For any privacy question or request, write to{" "}
              <a
                href={`mailto:${publicEmail}`}
                className="font-medium text-brand-700 hover:text-brand-800"
              >
                {publicEmail}
              </a>
              . Tell us which business you are asking about and what you want us to
              do. We will not ask you for a password or a one-time code.
            </p>
            <p>
              If you are unhappy with how a request was handled, you may complain
              to the Data Protection Commission of Ghana through its published
              channels at any time. Complaining to the Commission does not stop you
              from also raising the matter with the business concerned.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">This website</h2>
            <p>
              The public pages do not contain analytics, tracking pixels or
              advertising code, and they do not set session cookies. The only
              form that stores anything is the account enquiry form described
              above. The public pages load their typeface from an external font
              service, so your browser contacts that service, which may be outside
              Ghana, when you view them.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">Changes</h2>
            <p>
              When this notice changes, the updated version is published on this
              page.
            </p>
          </div>

          <div className="space-y-3 text-base leading-relaxed text-ink">
            <h2 className="text-xl font-semibold text-ink-deep">Related</h2>
            <p>
              See the{" "}
              <Link href="/terms" className="font-medium text-brand-700 hover:text-brand-800">
                service terms notice
              </Link>{" "}
              and the{" "}
              <Link href={BUSINESS_LOGIN_PATH} className="font-medium text-brand-700 hover:text-brand-800">
                business sign in
              </Link>
              .
            </p>
          </div>
        </div>
      </Section>

      <Section tone="ivory">
        <SectionHeading
          eyebrow="Scope"
          title="What this page is"
          lead="A plain description of how the deployed product handles information. It is not a certification, a regulatory approval or a security guarantee."
        />
      </Section>
    </>
  );
}
