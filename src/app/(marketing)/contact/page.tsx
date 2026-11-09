import { ContactForm } from './contact-form'

export const metadata = { title: 'Contact' }

export default function Contact() {
  return (
    <section className="mx-auto grid max-w-[1180px] gap-12 px-5 pb-20 pt-14 lg:grid-cols-[1fr_1fr]">
      <div>
        <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">Write to us.</h1>
        <p className="mt-4 max-w-md text-lg leading-relaxed text-ink-2">Questions about a metric, the API or a plan. The form opens your own email app with the message filled in. Nothing is saved on this site.</p>
        <p className="mt-6 text-sm text-muted">Already have an account? Open a thread from Help inside the app instead.</p>
      </div>
      <ContactForm />
    </section>
  )
}
