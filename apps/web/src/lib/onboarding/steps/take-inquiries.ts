import type { StepDefinition } from '../checklist';

export default {
	order: 65,
	title: 'Take booking inquiries',
	gets: 'Promoters can ask to book you from your page.',
	href: '/dashboard/profile#takes-inquiries',
	applies: ({ profile }) => !!profile?.performer,
	done: ({ profile }) => profile?.takesInquiries === true
} satisfies StepDefinition;
