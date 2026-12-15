# Private booking details

A DJ's private booking details (email, phone, rates, tech rider, hospitality, and what each fee level costs) sit in their own booking details space (`BookingDetailsService`), which only the root reads. The people who answer their bookings read and edit them through the site, which checks bookings.answer on every read: the DJ at `/dashboard/profile/booking`. Staff read them there too, never change them, and each staff read goes in the audit log, which the panel lists for the DJ's people as a receipt. Everyone else gets nothing; a press kit carries its own contact.
