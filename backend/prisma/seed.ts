/**
 * Seeds only facts that the website already publishes (src/data/site.ts and
 * src/data/partners.ts in the frontend) plus the first super admin.
 * No events, speakers or prices are invented. Safe to run repeatedly.
 *
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='...' npm run db:seed
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import { hashPassword } from '../src/modules/auth/password.js';

const db = new PrismaClient();

const settings: Record<string, Prisma.InputJsonValue> = {
  countdown: { enabled: true, target: '2027-04-25T09:00:00+05:30', targetLabel: '25 April 2027', datesToBeAnnounced: true },
  dates: { full: 'Late April – Early May 2027' },
  contact: { phone: '+91-7303618662', email: 'swisf2027@gmail.com' },
  socials: {
    instagram: { label: 'Instagram', handle: 'ecell_nitmeghalaya', url: 'https://www.instagram.com/ecell_nitmeghalaya/' },
    linkedin: { label: 'LinkedIn', handle: 'E-Cell NIT Meghalaya', url: 'https://www.linkedin.com/company/e-cell-nit-meghalaya/posts/' },
    youtube: { label: 'YouTube', handle: 'E-Cell NIT Meghalaya', url: 'https://www.youtube.com/@nitm_ecell' },
  },
  registration: { open: false },
};

// The six partner categories shown as "Coming soon" on /sponsors.
const tiers = [
  { name: 'Associate Partner', icon: 'Crown', accent: 'saffron' },
  { name: 'Startup Arena Partner', icon: 'Rocket', accent: 'royal' },
  { name: 'Festival Partner', icon: 'Music', accent: 'violet' },
  { name: 'Knowledge Partner', icon: 'Lightbulb', accent: 'teal' },
  { name: 'Hospitality Partner', icon: 'BedDouble', accent: 'teal' },
  { name: 'Media Partner', icon: 'Radio', accent: 'royal' },
];

async function main() {
  for (const [key, value] of Object.entries(settings)) {
    // Never overwrite values an admin has already changed.
    await db.siteSetting.upsert({ where: { key }, create: { key, value }, update: {} });
  }
  for (const [i, t] of tiers.entries()) {
    await db.sponsorTier.upsert({ where: { name: t.name }, create: { ...t, displayOrder: i + 1 }, update: {} });
  }

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (email && password) {
    if (password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      console.log(`Admin ${email} already exists (role ${existing.role}); left unchanged.`);
    } else {
      await db.user.create({
        data: { email, fullName: process.env.SEED_ADMIN_NAME || 'SWISF Admin', passwordHash: await hashPassword(password), role: 'SUPER_ADMIN', isEmailVerified: true },
      });
      console.log(`Created SUPER_ADMIN ${email}`);
    }
  } else {
    console.log('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: no admin created.');
  }
  console.log(`Seeded ${Object.keys(settings).length} settings and ${tiers.length} partner categories.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
