# Booking inquiries

A booking inquiry (`/dashboard/bookings/new?performer=<performer URI>`) opens a private thread, a space of its own, shared only with whoever answers for the performer. The performer is a DJ Find DJs lists who turned on Take inquiries, and the thread is shared with them and the people in their space who answer bookings. It has show details up front and a status flow (open → negotiating → confirmed / declined / cancelled). The side being booked negotiates, confirms or declines; the promoter can confirm once that side has answered, or withdraw; either side can cancel a confirmed booking. The server refuses any other change (`src/lib/bookings.page-only.ts`).

Take inquiries is off until the DJ turns it on in their profile's DJ section, which the `/dashboard` checklist asks them to do. Turning it off stops new inquiries and leaves their open threads as they are.

Only a promoter sends one: the sender's own profile needs I put on shows turned on, which `BookingService.start` checks before anything is written. Anyone else gets a link to their profile in place of the form. A party's `bookings.send` doesn't change that, since a thread's promoter is always the person who sent it, never the party.

Staff can open a thread they aren't in and read it as the DJ's side would. `BookingService.openThread` records each such read in the audit log as `booking.read`, and the thread lists the latest ten for both sides, as booking details list theirs. Staff get no reply form, and still can't write in the thread.
