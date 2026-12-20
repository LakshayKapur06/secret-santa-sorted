# Secret Santa, Sorted

**One-line pitch**  
A private Secret Santa exchange that keeps the surprise and repairs the draw when somebody has to withdraw.

**Problem**  
Informal exchanges are easy to set up but hard to manage when certain pairs are off-limits, the organizer wants to stay surprised, or a participant leaves after people have bought gifts.

**Solution**  
Create an invitation-only group with a gift budget, dates and directional exclusions. The app runs a complete draw and gives each participant access to only their own recipient and that person’s wishlist. If someone withdraws, it repairs the draw with the fewest possible recipient changes for that removal.

**Audience**  
Friend groups, families, university clubs and small workplace teams.

**Features**  
Shareable links with one-click copying and device sharing, automatic or organizer-initiated draws, multi-currency gift budgets, private wishlist and recipient reveal, late withdrawal approvals, private inbox with unread indicator, and opt-in email preferences.

**Technical innovation**  
A randomized augmenting-path matching algorithm respects directional hard constraints. After a withdrawal, shortest alternating-path repair preserves existing matches wherever possible. The authoritative state and outbox drafts commit atomically, and email delivery runs asynchronously.

**AWS architecture**  
Infrastructure definitions cover Amplify Hosting, Cognito, API Gateway, Lambda, DynamoDB, EventBridge Scheduler and CloudWatch. In SES mode, Amazon SNS reports email delivery outcomes to the worker. [Architecture diagram](ARCHITECTURE.md)

**Current execution and validation**  
The public AWS deployment is running in Mumbai. The inbox works independently of the SES integration. SES confirmed delivery of two real transactional emails, and the consenting recipient saw both in their mailbox. AWS declined production access, so general email sending remains restricted. See [Test report](TEST_REPORT.md) for executed checks.

**Application URL**  
[Secret Santa, Sorted](https://main.d35eggvsbog7gw.amplifyapp.com)

**Future work**  
Expand deployment verification across the external authentication and email flows, shorten notification visibility delays on heavily used exchanges, and add an organizer-friendly way to archive finished exchanges.
