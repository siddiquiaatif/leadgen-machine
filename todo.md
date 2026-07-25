# Project TODO — AI Lead Generation Machine

## Design Foundation
- [x] International Typographic Style theme (white canvas, red square accents, black sans-serif, strict grid, fine black dividers, zero border-radius)
- [x] Dashboard shell with sidebar navigation adapted to Swiss style

## Feature 1: Product & ICP Setup
- [x] Product form: name, description, value proposition
- [x] ICP form: industry, company size, job titles, geography
- [x] Persist product/ICP per user; support multiple products

## Feature 2: Lead Discovery
- [x] AI-powered web-source lead search (business directories, company websites)
- [x] CSV upload import with column mapping
- [x] Manual lead add form
- [x] Lead stores company name, contact name, email, phone, LinkedIn, website, source

## Feature 3: AI Lead Research
- [x] Enrich lead with company background, pain points, ICP relevance via LLM
- [x] Research stored per lead, visible in lead detail
- [x] Bulk "research all unresearched" action

## Feature 4: AI Lead Scoring
- [x] Score each lead Hot / Warm / Cold with numeric score (0-100)
- [x] Reasoning summary displayed per lead
- [x] Score badge visible in lists and pipeline

## Feature 5: Personalized Outreach Generation
- [x] AI-generated email, LinkedIn, SMS messages per lead
- [x] Based on research data + product value proposition
- [x] Editable before marking sent

## Feature 6: Outreach Sequences & Follow-Up
- [x] Multi-step sequence with Day 1, Day 3, Day 7 delays
- [x] Per-step status: pending, sent, replied
- [x] Mark replied stops remaining steps

## Feature 7: Meeting Booking
- [x] Generate meeting request message per lead
- [x] Booking status: Requested, Confirmed, Completed

## Feature 8: Sales Pipeline (Kanban)
- [x] Stages exactly: New, Researched, Outreach Sent, Follow-Up, Meeting Booked, Closed
- [x] Drag-and-drop between stages

## Feature 9/10: Analytics Dashboard
- [x] Total leads, score distribution, outreach sent, replies, meetings booked
- [x] Charts styled to Swiss design

## Feature 11: Automated Email Alerts
- [x] Alert owner when lead replies to outreach
- [x] Alert owner when meeting is confirmed
- [x] Alert owner when a Hot lead is discovered

## Feature 12: Background Cron Job
- [x] Heartbeat cron triggers due follow-up steps automatically (Day 3, Day 7)
- [x] Cron handler at /api/scheduled/followups, idempotent

## Quality
- [x] Vitest coverage for core procedures (21 tests passing)
- [x] Responsive across devices
- [x] End-to-end test with LoadGo as first product (scripts/e2e-loadgo.ts — 12 steps pass; cron sim scripts/e2e-cron.ts — idempotent)
- [x] Fix Pipeline empty-state flash during product load (skeleton guard)
- [x] Fix Activity type badge overflow (short labels + truncate)

## Feature 13: Google Places-backed Verified Discovery
- [x] Server: places search via built-in Maps proxy (Places Text Search) returning real businesses for a query + location
- [x] Discover procedure: insert verified leads; phone, website, location as lead fields; full address + Google rating stored in sourceDetail; source = places
- [x] Lead detail page shows the Source panel with verified address + rating
- [x] Dedupe: skip businesses already in the lead list for the product
- [x] UI: discovery modal gets Verified (Google Places) vs AI Suggestions mode toggle with location input
- [x] Leads table shows VERIFIED source badge for Places leads
- [x] Vitest coverage for places discovery procedure (23 tests passing)
- [x] E2E test with LoadGo query in a real city (scripts/e2e-places.ts — 5 real Mumbai businesses with phones, dedupe verified)
