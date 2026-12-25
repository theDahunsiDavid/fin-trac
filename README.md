# FinTrac - Personal Finance Tracker

A privacy-friendly, local-first personal finance tracker Progressive Web App (PWA) built with AI-assisted development practices.

## Table of Contents

- [Quick Start](#quick-start)
- [Using the App](#using-the-app)
- [What It Does](#what-it-does)
- [Technology Stack](#technology-stack)
- [Project Structure & Data Models](#project-structure--data-models)
- [Architecture & Design Patterns](#architecture--design-patterns)
- [Development Environment](#development-environment)
- [Deployment & Production](#deployment--production)
- [Project Goals & AI Integration](#project-goals--ai-integration)
- [Project Deliverables](#project-deliverables)

<br>

## Quick Start

### Prerequisites
- Node.js (v18 or higher)
- npm

### Setup & Installation

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd fin-trac
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Start the development server:**

   **For local development only:**
   ```bash
   npm run dev
   ```

   **For mobile device access (recommended for PWA testing):**
   ```bash
   npm run dev -- --host
   ```

   When using `--host`, Vite will show multiple URLs:
   ```
   ➜  Local:   http://localhost:5173/
   ➜  Network: http://192.168.1.xxx:5173/
   ```

4. **Open your browser:**

   **Desktop access:**
   Navigate to `http://localhost:5173` to view the application.

   **Mobile device access:**
   1. **Ensure devices are on the same network** (same WiFi)
   2. **Find your computer's IP address:**
      ```bash
      # On Linux
      ip addr show | grep "inet 192"
      # Or use the Network URL shown by Vite
      ```
   3. **Open on mobile browser:**
      Navigate to `http://YOUR_IP_ADDRESS:5173` (e.g., `http://192.168.1.100:5173`)
   4. **Install as PWA** (optional):
      - Chrome/Safari: Look for "Add to Home Screen" or "Install App" prompt
      - Test offline functionality and mobile responsiveness

   **Troubleshooting Mobile Access:**
   - **Firewall**: Ensure port 5173 is open on your development machine
   - **Network**: Both devices must be on the same local network
   - **HTTPS**: Some PWA features require HTTPS (use ngrok for testing if needed)

### Available Scripts

- `npm run dev` - Start development server (localhost only)
- `npm run dev -- --host` - Start development server accessible on network (for mobile testing)
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm test` - Run tests in watch mode
- `npm run test:run` - Run tests once
- `npm run test:coverage` - Generate test coverage report

<br>

## Using the App

Now that you have FinTrac running, here's how to use the application:

### First Time Setup

1. **Open the application** in your browser at `http://localhost:5173`

2. No account, server, or environment configuration is required — FinTrac runs fully locally in your browser using IndexedDB.

3. Optionally install it as a PWA via your browser's "Add to Home Screen" / "Install App" option.

### Adding Your First Transaction

1. **Add a transaction** by clicking either:
   - **"Inflow"** button (top right) - for income/money coming in
   - **"Spend"** button (top right) - for expenses/money going out

2. **Fill out the transaction form**:
   - **Description**: What the transaction was for (e.g., "Grocery shopping", "Salary")
   - **Amount**: How much money (e.g., 50.00)
   - **Category**: Select from predefined categories or create a custom one
   - **Date**: Defaults to today, but you can change it

3. **Save the transaction** - click "Add Transaction"

4. **Watch the dashboard populate**:
   - You'll immediately see your charts and balance summary update
   - The line chart shows trends over time
   - Balance summary shows total income, expenses, and net balance

### Backup & Restore

FinTrac stores data only in this browser profile's IndexedDB. To preserve or move your data, use the **Backup & Restore** button in the toolbar:

1. **Export backup**: Downloads a `fintrac-legacy-backup` v1 JSON file containing your transactions and categories. Backups are not encrypted — store them safely.
2. **Restore backup**: Restores a previously exported backup into a **fresh, empty database** only. Restore is rejected when the database already has data. The app refreshes automatically after a successful restore.

### Persistent Storage

On startup, FinTrac asks the browser for persistent storage (`navigator.storage.persist()`) on a best-effort basis so IndexedDB is less likely to be evicted under storage pressure. Granting or denying this request does not affect app functionality, and it is **not** a backup — export a backup regularly if the data matters to you.

### Working Offline

- **Full offline capability**: The app works completely without an internet connection
- **Data persistence**: All your data is stored locally and survives browser restarts
- **PWA installation**: Install the app on your device using "Add to Home Screen" for a native app experience

### Troubleshooting Common Issues

- **Data missing after clearing browser data**: Clearing site data removes IndexedDB; restore a previously exported backup into the fresh empty database
- **Empty charts**: Add a few transactions with different categories to see meaningful visualizations
- **Mobile access**: Ensure both devices are on the same WiFi network when using `npm run dev -- --host`

<br>

## What It Does

### Core Features (Completed)
- **Transaction Management**
  - [x] Add income/expense transactions manually
  - [x] Transaction fields: date, description, amount, currency, type (credit/debit), category, tags
  - [x] Form validation and error handling
  - [ ] Edit and delete existing transactions

- **Data Visualization Dashboard**
  - [x] Balance summary (net balance, expenses)
  - [x] Monthly spending trends (line chart)
  - [x] Interactive charts using Recharts
  - [x] Responsive design for mobile and desktop
  - [ ] Spending by category (pie chart)

- **Local-First Storage**
  - [x] All data stored locally using IndexedDB via Dexie
  - [x] Offline-first functionality
  - [x] Data persistence across browser sessions
  - [x] Manual legacy backup export and empty-database restore (`fintrac-legacy-backup` v1)
  - [x] Best-effort browser persistent storage request (not a backup)

- **Category Management**
  - [x] Predefined categories (Food, Transport, Entertainment, etc.)
  - [ ] Custom category creation
  - [ ] Color-coded categories for visual distinction

### Advanced Features (In Progress)
- **Multi-device Sync** (not implemented)
  - Legacy CouchDB synchronization has been removed from the app and must not be reintroduced
  - A future encrypted backend sync design is outlined in `logs/rethink.md`; it is not implemented yet

- **Enhanced UX**
  - [x] Loading states and error handling
  - [x] Empty state messages
  - [x] Mobile-responsive design
  - [ ] Dark mode support

### Future Enhancements
- CSV import/export (beyond the existing legacy backup export/restore)
- Budget tracking and alerts
- Receipt photo attachment
- Advanced filtering and search
- Data analytics and insights
- Multiple currency support

<br>

## Technology Stack

### Frontend
- **React 19** - UI library with modern hooks and patterns
- **Vite** - Fast build tool and development server
- **TypeScript** - Static type checking for enhanced code quality
- **Tailwind CSS** - Utility-first CSS framework for rapid styling

### Data & Storage
- **Dexie.js** - Local IndexedDB database for offline-first records

### Visualization
- **Recharts** - React chart library for interactive data visualization

### Testing
- **Vitest** - Fast unit test runner
- **React Testing Library** - Component testing utilities
- **jsdom** - DOM simulation for testing

### Development Tools
- **ESLint** - Code linting and style enforcement
- **Prettier** - Code formatting
- **Git** - Version control with conventional commits

### Deployment
- **Vercel** - Deployed as a static site; live at https://fintrac-live.vercel.app

<br>

## Project Structure & Data Models

### Directory Structure
```bash
fin-trac/
├── src/
│   ├── components/          # Reusable UI components (Button, Card, Header, Modal, etc.)
│   ├── features/           # Feature-based modules organized by domain
│   │   ├── transactions/   # Transaction management
│   │   │   ├── components/ # Transaction-specific components
│   │   │   └── hooks/      # Transaction-related hooks
│   │   ├── backup/         # Legacy backup export/restore UI
│   │   └── dashboard/      # Analytics and visualization
│   │       ├── components/ # Chart and summary components
│   │       └── hooks/      # Dashboard data processing hooks
│   ├── services/           # External services and utilities
│   │   ├── backup/        # Legacy backup export/restore format and service
│   │   ├── db/            # Dexie database configuration, schema, and legacy category defaults
│   │   ├── repos/         # Data access repositories (CRUD operations)
│   │   └── utils/         # Utility functions (currency, date, UUID, validation, persistent storage)
│   ├── hooks/             # Shared custom hooks
│   ├── test/              # Test utilities and setup
│   └── assets/            # Static assets (images, icons)
├── public/                # Static assets served directly
├── scripts/               # Build and utility scripts
├── dist/                  # Production build output (generated)
├── coverage/              # Test coverage reports (generated)
└── node_modules/          # Dependencies (generated)
```

**Category Model**
```ts
{
  id: string;
  name: string; // e.g. "Food", "Transport"
  color: string; // Tailwind color class for chart legend
}
```

<br>

## Architecture & Design Patterns

### Local-First Approach
FinTrac prioritizes local data storage and offline functionality:
- All user data remains on the device in IndexedDB
- Manual legacy backup export/restore is the only way data moves out of the browser
- No backend, account, or external service is required
- Privacy-by-design architecture

### Data Flow Architecture
```
UI Components → Custom Hooks → Repository Layer → Dexie.js → IndexedDB
                                      ↓
                         Legacy Backup Export / Restore (manual JSON file)
```

### Component Architecture
- **Feature-based organization** with clear separation of concerns
- **Custom hooks** for state management and business logic
- **Repository pattern** for data access abstraction
- **Service layer** for external integrations and utilities

### System Boundaries
- **Frontend-only architecture** - No backend server or environment variables required
- **Progressive Web App** - Installable, offline-capable
- **Local-first storage** - IndexedDB via Dexie
- **Manual data portability** - Legacy backup export and fresh empty-database restore

### Performance & Optimization
- **Tree shaking** enabled via Vite
- **Code splitting** into framework/vendor/app chunks
- **IndexedDB** for fast local data access

<br>

## Development Environment

### System Requirements
- **Operating System**: Linux (development tested on Arch Linux)
- **Node.js**: Version 18 or higher
- **Package Manager**: npm (included with Node.js)
- **Browser**: Modern browser with IndexedDB support

### Testing

This project uses Vitest as the testing framework, integrated with React Testing Library for component and hook testing.

#### Running Tests

```bash
# Run tests in watch mode
npm test

# Run tests once
npm run test:run

# Generate coverage report
npm run test:coverage
```

<br>

#### Test Structure

Tests are co-located with the code they test, following the pattern `ComponentName.test.tsx` or `utilityName.test.ts`:

- **Unit Tests**: Utilities, repositories, hooks
- **Integration Tests**: Components, user flows

#### Writing Tests

For utility functions:
```typescript
import { describe, it, expect } from 'vitest';
import { formatCurrency } from './currencyUtils';

describe('formatCurrency', () => {
  it('formats amount with default currency', () => {
    expect(formatCurrency(1000)).toBe('$1,000.00');
  });
});
```

For React components:
```typescript
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TransactionForm } from './TransactionForm';

describe('TransactionForm', () => {
  it('renders form fields', () => {
    render(<TransactionForm addTransaction={mockFn} />);
    expect(screen.getByPlaceholderText('Description')).toBeInTheDocument();
  });
});
```

<br>

### Advanced Setup Options

FinTrac requires no environment variables and no external services. The planned future architecture is documented in `logs/rethink.md`; current releases stay local-first with manual backup/restore.

<br>

### Contributing

#### Development Guidelines
1. **Follow the established architecture** patterns outlined in `AGENTS.md`
2. **Write tests** for new features and bug fixes
3. **Use TypeScript strictly** - no `any` types
4. **Follow feature-based organization** for new modules
5. **Maintain AI-assisted development** practices

#### Code Quality Standards
- **ESLint configuration** for consistent code style
- **Prettier formatting** for automated code formatting
- **TypeScript strict mode** for type safety
- **Test coverage** requirements for critical business logic
- **Conventional commits** for clear version history

#### Getting Started with Development
1. **Read this README** for project understanding
2. **Review the architecture rules** in `AGENTS.md`
3. **Run the test suite** to ensure setup is correct
4. **Start with small changes** to understand the codebase
5. **Use AI tools** for scaffolding and assistance

<br>

## Deployment & Production

### Production Build
```bash
npm run build
```
Generates optimized static files in the `dist/` directory.

### Deployment to Vercel

The app is deployed to Vercel (free tier) as a static site and auto-deploys from the `main` branch. Live deployment: **https://fintrac-live.vercel.app**

1. **Connect repository** to Vercel dashboard
2. **Configure build settings** (Vercel auto-detects Vite):
   - Build Command: `npm run build`
   - Output Directory: `dist`
3. **Deploy automatically** on main branch commits

### Environment Configuration
- **No environment variables required** — the current app runs fully offline/local on IndexedDB
- Legacy CouchDB sync has been removed; obsolete sync/CouchDB environment variables should be removed from deployment settings
- Local `.env` files are gitignored; never commit secrets
- **PWA manifest/service worker**: not yet included — offline persistence relies on IndexedDB and the best-effort persistent storage request

## Project Goals & AI Integration

FinTrac is a capstone project for the AI for Developers II program that demonstrates practical application of AI-assisted development practices. The application serves as a privacy-friendly, local-first personal finance dashboard.

### Primary Objectives
- Apply AI-assisted development workflows in a real-world project
- Demonstrate schema-aware coding and automated review processes
- Showcase effective use of in-IDE AI tooling
- Build a functional, user-friendly finance tracking application

### AI Integration in Development
- **Planning & Architecture**: AI-assisted project structure and technical decisions
- **Code Generation**: Automated React component and TypeScript interface creation
- **Testing**: AI-generated test suites and edge case identification
- **Documentation**: Living documentation maintained with AI assistance
- **Debugging**: AI-powered error analysis and resolution suggestions

### Tools Used
- **Zed Editor** with integration with GitHub Copilot for in-IDE assistance
- **OpenCode CLI** for scaffolding initial base project files and folders
- **context7 MCP** for context-aware code generation
- **Context-driven prompts** for maintaining code consistency

### User Experience Focus

**Target Users:**
- **Individuals** seeking simple, private expense tracking
- **Privacy-conscious users** who prefer local data storage
- **Users** wanting offline-capable financial tools
- **Users** who want to move data between browsers using manual backup files

**Key User Flows:**
1. **Quick Transaction Entry**: Add expense/income in under 30 seconds
2. **Visual Insights**: View spending patterns through interactive charts
3. **Data Management**: Edit, delete, and categorize transactions
4. **Backup & Restore**: Export a JSON backup and restore it into a fresh browser profile

<br>

## Project Deliverables

### Completed Deliverables
1. **Production-Ready Application**
   - Fully functional finance tracker PWA
   - Responsive design for all screen sizes
   - Offline-capable with local data persistence
   - Manual legacy backup export and empty-database restore

2. **Comprehensive Source Code**
   - Well-structured, maintainable codebase
   - TypeScript for type safety and developer experience
   - Comprehensive test suite with good coverage
   - Clear separation of concerns and modular architecture

3. **Documentation & Examples**
   - Detailed README with setup instructions
   - Architecture documentation in `AGENTS.md`
   - Inline code comments and type definitions
   - AI tool integration examples and workflows

---

*Built with AI-assisted development practices as part of the AI for Developers II program. Demonstrates modern web development patterns, local-first architecture, and privacy-focused design.*
