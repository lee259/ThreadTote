use crossterm::{
    cursor::{Hide, Show},
    event::{self, Event, KeyCode, KeyEventKind, KeyModifiers},
    execute,
    terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui::{
    backend::CrosstermBackend,
    layout::{Constraint, Layout, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span, Text},
    widgets::{Block, BorderType, List, ListItem, ListState, Padding, Paragraph, Wrap},
    Frame, Terminal,
};
use std::{env, io};

pub(super) struct Entry {
    pub title: String,
    pub detail: String,
    pub count: Option<usize>,
}

impl Entry {
    pub fn new(title: impl Into<String>, detail: impl Into<String>) -> Self {
        Self {
            title: title.into(),
            detail: detail.into(),
            count: None,
        }
    }

    pub fn counted(mut self, count: usize) -> Self {
        self.count = Some(count);
        self
    }
}

pub(super) struct Menu<'a> {
    pub section: &'a str,
    pub title: &'a str,
    pub hint: &'a str,
    pub entries: &'a [Entry],
}

impl Menu<'_> {
    pub fn choose(self) -> io::Result<Option<usize>> {
        Ok(self
            .interact(false)?
            .and_then(|items| items.first().copied()))
    }

    pub fn choose_many(self) -> io::Result<Option<Vec<usize>>> {
        self.interact(true)
    }

    fn interact(&self, multiple: bool) -> io::Result<Option<Vec<usize>>> {
        if self.entries.is_empty() {
            return Ok(Some(Vec::new()));
        }
        enable_raw_mode()?;
        let _screen = Screen;
        execute!(io::stderr(), EnterAlternateScreen, Hide)?;
        let mut terminal = Terminal::new(CrosstermBackend::new(io::stderr()))?;
        let palette = Palette::new();
        let mut list = ListState::default().with_selected(Some(0));
        let mut selected = vec![true; self.entries.len()];
        loop {
            terminal.draw(|frame| self.draw(frame, &mut list, &selected, multiple, &palette))?;
            let Event::Key(key) = event::read()? else {
                continue;
            };
            if key.kind == KeyEventKind::Release {
                continue;
            }
            let index = list.selected().unwrap_or_default();
            let last = self.entries.len() - 1;
            match key.code {
                KeyCode::Esc | KeyCode::Char('q') => return Ok(None),
                KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                    return Ok(None);
                }
                KeyCode::Enter if multiple => {
                    return Ok(Some(
                        selected
                            .into_iter()
                            .enumerate()
                            .filter_map(|(index, checked)| checked.then_some(index))
                            .collect(),
                    ));
                }
                KeyCode::Enter => return Ok(Some(vec![index])),
                KeyCode::Char(' ') if multiple => selected[index] = !selected[index],
                KeyCode::Char('a') if multiple => {
                    let select_all = selected.iter().any(|&checked| !checked);
                    selected.fill(select_all);
                }
                KeyCode::Up | KeyCode::Char('k') => list.select(Some(index.saturating_sub(1))),
                KeyCode::Down | KeyCode::Char('j') => list.select(Some((index + 1).min(last))),
                KeyCode::Home => list.select(Some(0)),
                KeyCode::End => list.select(Some(last)),
                KeyCode::PageUp => list.select(Some(index.saturating_sub(8))),
                KeyCode::PageDown => list.select(Some((index + 8).min(last))),
                _ => {}
            }
        }
    }

    fn draw(
        &self,
        frame: &mut Frame<'_>,
        state: &mut ListState,
        checked: &[bool],
        multiple: bool,
        palette: &Palette,
    ) {
        let area = frame.area();
        frame.render_widget(Block::new().style(palette.canvas), area);
        let [header, body, footer] = Layout::vertical([
            Constraint::Length(3),
            Constraint::Min(1),
            Constraint::Length(2),
        ])
        .margin(1)
        .areas(area);
        frame.render_widget(
            Paragraph::new(Text::from(vec![
                Line::from(vec![
                    Span::styled(" ThreadTote ", palette.badge),
                    Span::styled(format!("  {}", self.section), palette.subtle),
                ]),
                Line::styled(self.title, palette.title),
            ])),
            header,
        );

        let wide = body.width >= 74 && body.height >= 9;
        let columns = Layout::horizontal([Constraint::Percentage(59), Constraint::Percentage(41)])
            .spacing(1)
            .split(body);
        let list_area = if wide { columns[0] } else { body };
        let shown = checked.iter().filter(|&&value| value).count();
        let title = if multiple {
            format!(" Selection  {shown}/{} ", checked.len())
        } else {
            " Actions ".into()
        };
        let block = palette.panel(title);
        let label_width = block.inner(list_area).width.saturating_sub(3);
        let rows = self.entries.iter().zip(checked).map(|(entry, &selected)| {
            row(entry, multiple.then_some(selected), label_width, palette)
        });
        frame.render_stateful_widget(
            List::new(rows)
                .block(block)
                .highlight_symbol("› ")
                .highlight_style(palette.focus),
            list_area,
            state,
        );

        if wide {
            let current = &self.entries[state.selected().unwrap_or_default()];
            let detail = if current.detail.is_empty() {
                self.hint
            } else {
                &current.detail
            };
            frame.render_widget(
                Paragraph::new(Text::from(vec![
                    Line::styled(&current.title, palette.title),
                    Line::raw(""),
                    Line::styled(detail, palette.body),
                    Line::raw(""),
                    Line::styled(self.hint, palette.subtle),
                ]))
                .wrap(Wrap { trim: true })
                .block(palette.panel(" Details ".into())),
                columns[1],
            );
        }
        draw_footer(frame, footer, multiple, palette);
    }
}

fn row<'a>(
    entry: &'a Entry,
    selected: Option<bool>,
    width: u16,
    palette: &Palette,
) -> ListItem<'a> {
    let mut spans = Vec::new();
    if let Some(selected) = selected {
        spans.push(Span::styled(
            if selected { "☑  " } else { "☐  " },
            palette.accent,
        ));
    }
    spans.push(Span::raw(&entry.title));
    if let Some(count) = entry.count {
        let count = count.to_string();
        let used = Line::from(spans.clone()).width() + count.len() + 1;
        if used <= usize::from(width) {
            spans.push(Span::raw(" ".repeat(usize::from(width) - used + 1)));
            spans.push(Span::styled(count, palette.subtle));
        }
    }
    ListItem::new(Line::from(spans))
}

fn draw_footer(frame: &mut Frame<'_>, area: Rect, multiple: bool, palette: &Palette) {
    let mut keys = vec![("↑↓", "Move")];
    if multiple {
        keys.push(("Space", "Toggle"));
        if area.width >= 58 {
            keys.push(("A", "All / none"));
        }
    }
    keys.extend([("↵", "Continue"), ("Esc", "Cancel")]);
    let mut spans = Vec::new();
    for (key, label) in keys {
        spans.push(Span::styled(key, palette.accent));
        spans.push(Span::styled(format!(" {label}   "), palette.subtle));
    }
    frame.render_widget(Paragraph::new(Line::from(spans)), area);
}

struct Screen;

impl Drop for Screen {
    fn drop(&mut self) {
        let _ = execute!(io::stderr(), Show, LeaveAlternateScreen);
        let _ = disable_raw_mode();
    }
}

struct Palette {
    canvas: Style,
    panel: Style,
    border: Style,
    title: Style,
    body: Style,
    subtle: Style,
    accent: Style,
    focus: Style,
    badge: Style,
}

impl Palette {
    fn new() -> Self {
        let color = env::var_os("NO_COLOR").is_none() && env::var("TERM").as_deref() != Ok("dumb");
        let foreground = |index| {
            if color {
                Style::new().fg(Color::Indexed(index))
            } else {
                Style::new()
            }
        };
        let background = |index| {
            if color {
                Style::new().bg(Color::Indexed(index))
            } else {
                Style::new()
            }
        };
        let accent = foreground(117).add_modifier(Modifier::BOLD);
        Self {
            canvas: background(233).patch(foreground(252)),
            panel: background(235).patch(foreground(252)),
            border: foreground(244),
            title: foreground(255).add_modifier(Modifier::BOLD),
            body: foreground(252),
            subtle: foreground(250),
            accent,
            focus: if color {
                background(24)
                    .patch(foreground(255))
                    .add_modifier(Modifier::BOLD)
            } else {
                Style::new().add_modifier(Modifier::REVERSED)
            },
            badge: if color {
                background(117)
                    .patch(foreground(234))
                    .add_modifier(Modifier::BOLD)
            } else {
                Style::new().add_modifier(Modifier::REVERSED | Modifier::BOLD)
            },
        }
    }

    fn panel(&self, title: String) -> Block<'_> {
        Block::bordered()
            .title(title)
            .border_type(BorderType::Rounded)
            .border_style(self.border)
            .padding(Padding::new(1, 1, 1, 0))
            .style(self.panel)
    }
}
