# Website Build Prompt: Ledger

Create a polished, responsive household finance and farm-management web app called **Ledger**.

## Product Context

Ledger is a private household command center backed by the user's own Google Sheet. It helps a family track income, expenses, investments, loans, budgets, reminders, credit cards, farm activity, animals, hatching records, and market investments from one mobile-first interface.

The app should feel like a calm financial cockpit: practical, trustworthy, warm, and information-dense without feeling overwhelming.

## Visual Direction

- Use an editorial financial-planning aesthetic rather than a generic SaaS dashboard.
- Use warm paper backgrounds, deep ink navy, banyan green, brick red, and marigold accents.
- Use an expressive serif display typeface similar to Fraunces for large headings and a clean sans-serif similar to Inter for controls and data.
- Avoid purple gradients, glassmorphism, excessive rounded cards, stock photography, and generic startup landing-page patterns.
- Use subtle paper-like tonal variation, restrained borders, and clear hierarchy.
- Use cards only for genuinely grouped tools or repeated records.
- Keep border radii moderate, around 8 to 14px.
- Use tabular numerals for monetary values.
- Add restrained hover, press, loading, and page-entry transitions.
- The desktop shell should use the available width up to approximately 1180px. On mobile it should become a full-height app with a fixed bottom navigation bar.

## Main Screens

### 1. Dashboard

Make this the primary command center.

Show:

- Greeting based on time of day.
- Current month net income.
- Income, expenses, and savings rate.
- Total outstanding loans and monthly EMI.
- Farm income, farm expense, and farm net.
- Financial-year income-versus-expense chart.
- Expense categories ranked by amount with progress bars.
- Credit-card utilization and warnings when utilization is high.
- Budget usage percentage and budget status.
- Open loan count and outstanding loan balance.
- Recent transactions as quick-access chips or rows.
- Quick actions for adding a transaction, adding a farm entry, opening reminders, and managing budgets.

If there is not enough data for a chart, show a useful empty state instead of a large blank area. Explain the next action with one concise sentence and provide a button to add the relevant data.

### 2. Add Transaction

Provide a fast mobile-friendly form for:

- Date
- Transaction type: Income, Expense, Investment, Loan Payment, or Transfer
- Category and subcategory
- Amount in INR
- Payment method
- Notes
- Visibility: public or only me

Use type chips or segmented controls. Change available categories based on the selected type. Make the save action prominent and show a brief confirmation state.

### 3. Transactions / Family Log

Create a searchable and filterable transaction log.

- Filter by transaction type.
- Show date, type, category, payment mode, amount, and notes.
- Use green for income, brick red for expense, marigold for investments, and ink for transfers.
- Sort newest first.
- Clearly distinguish entries that require approval.
- Allow owners to delete entries and family members to submit changes for approval.

### 4. Budgets

Allow users to define monthly category limits and compare current spending against those limits.

- Show total budget, spent amount, remaining amount, and percentage used.
- Use green, marigold, and red threshold states.
- Show the categories closest to exceeding their limits.
- Provide a direct action to edit budgets.

### 5. Reminders

Support household reminders such as birthdays, insurance renewals, recharges, and subscriptions.

Each reminder should include:

- Title
- Type
- Due date
- Repeat frequency
- Priority
- Days-before notification setting
- Notes
- Completed state

Sort by urgency and priority. Highlight overdue and due-today reminders.

### 6. Loans

Show:

- Lender and loan name
- Principal
- Interest rate
- Tenure
- Monthly EMI
- Amount paid
- Outstanding balance
- Payment progress
- Closed or active state

Include a loan calculator and an action to record a loan payment.

### 7. Credit Cards

Show each configured card with:

- Credit limit
- Current financial-year spend
- Utilization percentage
- Visual progress bar
- Warning state above 80 percent utilization
- Link to card transactions

### 8. Farm, Animals, and Hatching

Support operational records for a household farm:

- Milk collection and sales
- Farm income and expenses
- Animal register
- Animal acquisition cost and useful life
- Production logs
- Batch and animal IDs
- Hatching tracker
- Notes and visibility controls

Keep these tools practical and compact, with strong forms and readable tables.

### 9. Daily Assist

Create a calm personal assistant screen with:

- Morning, Focus, and Evening modes.
- Weekly diet and workout plans for owners.
- A daily note saved locally on the device.
- Reminder-aware suggestions.
- Today's spend, this month's spend, reminder count, and budget status.
- Quick actions to log a transaction or review reminders.
- Optional AI chat connected through a secure server endpoint. Never expose provider API keys in browser code.

### 10. Notifications and More

Provide settings for:

- Browser notification permission.
- Web Push subscription for mobile background notifications.
- Google account and family access management.
- Bank names and card configuration.
- Data export and backup.
- Clear selected data with confirmation.
- Install instructions for iPhone Safari and Android Chrome.

Use a service worker for push notifications. Store only the public VAPID key in the browser. Send subscriptions to a secure backend endpoint that owns the VAPID private key.

## Navigation

Use a fixed bottom navigation bar on mobile with concise icon-plus-label items:

- Dashboard
- Assist
- Add
- Farm
- Animals
- Hatch
- Log
- Family Log
- Import
- Cards
- Reminders
- Loans
- Notify
- ITOS
- More

On larger screens, preserve the same navigation model but allow a wider working canvas and horizontally grouped controls.

## Data and Security

- Authenticate with Google OAuth.
- Store application data in the user's own Google Sheet through the Google Sheets API.
- Keep owner and family-member permissions distinct.
- Never put private API keys in frontend code.
- Use optimistic UI updates with a visible sync indicator.
- Poll or refresh remote data periodically so family changes appear without a full reload.
- Provide clear offline and sync-error states.
- Use INR formatting with the Indian numbering system.

## Empty, Loading, and Error States

Design these states intentionally:

- Loading: calm, branded loading message with no layout jump.
- Empty chart: explain what data is missing and offer a relevant add action.
- Empty transaction list: invite the first entry.
- Sync failure: visible but dismissible message with retry guidance.
- Notification setup incomplete: explain that local alerts work while the app is open and that Web Push needs backend configuration.

## Responsive Requirements

- Mobile width: full-height, touch-friendly, fixed bottom navigation.
- Tablet and desktop: centered shell up to approximately 1180px with a multi-column information layout where useful.
- Use stable dimensions for charts, buttons, nav items, and form controls.
- Avoid horizontal overflow except for intentionally scrollable logs and activity chips.
- Ensure every amount, heading, status pill, and button label fits cleanly at narrow widths.

## Quality Bar

Build the actual working app as the first screen, not a marketing landing page. Prioritize repeated household workflows: checking today's position, adding an entry, reviewing reminders, seeing budget pressure, and understanding outstanding loans. Keep the interface warm, precise, and operationally useful.
