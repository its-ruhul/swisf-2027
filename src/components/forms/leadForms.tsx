import { useEffect, useState } from 'react';
import { api, type LeadOptions } from '../../lib/api';
import FormModal from './FormModal';
import LeadForm, { type Field } from './LeadForm';

type ModalProps = { open: boolean; onClose: () => void };

let optionsCache: Promise<LeadOptions> | null = null;
function useLeadOptions(open: boolean) {
  const [options, setOptions] = useState<LeadOptions | null>(null);
  useEffect(() => {
    if (!open || options) return;
    optionsCache ??= api.get<LeadOptions>('/leads/options').then((r) => r.data);
    optionsCache.then(setOptions).catch(() => {
      optionsCache = null;
    });
  }, [open, options]);
  return options;
}

const contactFields: Field[] = [
  { name: 'fullName', label: 'Full name', required: true, autoComplete: 'name', maxLength: 120 },
  { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'email', half: true },
  { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', half: true, placeholder: '+91' },
];

/** Replaces the hero's "Register Interest" Google Form when the API is enabled. */
export function InterestModal({ open, onClose }: ModalProps) {
  const options = useLeadOptions(open);
  const fields: Field[] = [
    ...contactFields,
    { name: 'category', label: 'I am a', type: 'select', required: true, options: (options?.interestCategories ?? []).map((c) => ({ value: c, label: c })) },
    { name: 'organisation', label: 'Institution / organisation', autoComplete: 'organization', maxLength: 200 },
    { name: 'city', label: 'City', autoComplete: 'address-level2', half: true, maxLength: 100 },
    { name: 'state', label: 'State', autoComplete: 'address-level1', half: true, maxLength: 100 },
    { name: 'message', label: 'Anything you would like us to know?', type: 'textarea', maxLength: 2000 },
    { name: 'consent', label: 'I agree to be contacted by the SWISF 2027 organising committee about the summit and festival.', type: 'checkbox', required: true },
  ];
  return (
    <FormModal open={open} onClose={onClose} title="Register your interest" intro="Be the first to hear when registrations open.">
      <LeadForm endpoint="/interest-registrations" fields={fields} submitLabel="Register interest" successTitle="You're on the list" onDone={onClose} />
    </FormModal>
  );
}

/** Replaces the Project Sunray schools mailto link when the API is enabled. */
export function SchoolModal({ open, onClose }: ModalProps) {
  const fields: Field[] = [
    { name: 'schoolName', label: 'School name', required: true, autoComplete: 'organization', maxLength: 200 },
    { name: 'board', label: 'Board', half: true, maxLength: 100, placeholder: 'CBSE, MBOSE, ICSE…' },
    { name: 'gradeRange', label: 'Classes taking part', half: true, maxLength: 50, placeholder: 'e.g. 8–12' },
    { name: 'city', label: 'City / town', required: true, half: true, maxLength: 100 },
    { name: 'state', label: 'State', required: true, half: true, maxLength: 100 },
    { name: 'contactName', label: 'Contact person', required: true, autoComplete: 'name', half: true, maxLength: 120 },
    { name: 'contactRole', label: 'Role', half: true, maxLength: 100, placeholder: 'Principal, teacher…' },
    { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'email', half: true },
    { name: 'phone', label: 'Phone', type: 'tel', required: true, autoComplete: 'tel', half: true, placeholder: '+91' },
    { name: 'expectedStudents', label: 'Approximate number of students', type: 'number' },
    { name: 'message', label: 'Message', type: 'textarea', maxLength: 2000 },
  ];
  return (
    <FormModal open={open} onClose={onClose} title="Register your school" intro="Bring your students into Project Sunray.">
      <LeadForm endpoint="/school-registrations" fields={fields} submitLabel="Register school" successTitle="School registered" onDone={onClose} />
    </FormModal>
  );
}

/** Replaces the "Become a Sponsor" Google Form when the API is enabled. */
export function SponsorModal({ open, onClose }: ModalProps) {
  const options = useLeadOptions(open);
  const fields: Field[] = [
    { name: 'organisation', label: 'Organisation', required: true, autoComplete: 'organization', maxLength: 200 },
    { name: 'contactName', label: 'Your name', required: true, autoComplete: 'name', maxLength: 120 },
    { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'email', half: true },
    { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel', half: true, placeholder: '+91' },
    { name: 'website', label: 'Website', type: 'url', autoComplete: 'url', placeholder: 'https://' },
    { name: 'tierId', label: 'Partnership of interest', type: 'select', options: (options?.sponsorTiers ?? []).map((t) => ({ value: t.id, label: t.name })) },
    { name: 'message', label: 'Tell us about your interest', type: 'textarea', maxLength: 3000 },
  ];
  return (
    <FormModal open={open} onClose={onClose} title="Partner with SWISF 2027" intro="Tell us how you'd like to collaborate and we'll be in touch.">
      <LeadForm endpoint="/sponsorship-enquiries" fields={fields} submitLabel="Send enquiry" successTitle="Enquiry received" onDone={onClose} />
    </FormModal>
  );
}
