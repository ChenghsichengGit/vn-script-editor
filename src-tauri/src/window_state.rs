// 記住視窗的大小、位置和最大化：一變動就存，下次打開照最後使用的視窗還原
//   不用 tauri-plugin-window-state：它只在正常結束時存（按「更新」會漏掉）、縮到最小時關閉會忘記最大化、每個視窗各記各的

use std::collections::{HashMap, HashSet};
use std::fs;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

const FILE: &str = "window.json";
const SAVE_DELAY: Duration = Duration::from_millis(300); // 停止拖曳、縮放多久後才存
const MIN_GRAB: i32 = 100; // 標題列至少要有這麼寬在螢幕裡，才抓得到視窗
const TITLE_HEIGHT: i32 = 30;
const CASCADE: i32 = 32; // 已經有別的視窗時，新視窗錯開多少

// 沒有最大化時的位置（含外框）和大小（不含外框），加上是不是最大化；單位是實際像素
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

#[derive(Clone, Copy, Debug)]
struct Area {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

pub struct WindowStates {
    known: Mutex<HashMap<String, Bounds>>, // 每個視窗最後一次的狀態
    changed: Sender<String>,
}

// 啟動時呼叫一次：開一條執行緒，等視窗停下來再存
pub fn init(app: &AppHandle) {
    let (changed, rx) = channel::<String>();
    app.manage(WindowStates { known: Mutex::new(HashMap::new()), changed });
    let app = app.clone();
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut last = first.clone();
            let mut labels = HashSet::from([first]);
            while let Ok(label) = rx.recv_timeout(SAVE_DELAY) {
                last = label.clone();
                labels.insert(label);
            }
            for label in labels.iter().filter(|l| **l != last).chain([&last]) {
                if let Some(w) = app.get_webview_window(label) {
                    remember(&w, label == &last);
                }
            }
        }
    });
}

// 還原上次的狀態並顯示視窗（視窗建立時是隱藏的，才不會先閃一下預設大小）
pub fn restore(window: &WebviewWindow) {
    let states = window.state::<WindowStates>();
    if let Some(saved) = load(window.app_handle()) {
        let others = window.app_handle().webview_windows().len().saturating_sub(1) as i32;
        let shifted = Bounds { x: saved.x + CASCADE * others, y: saved.y + CASCADE * others, ..saved };
        let b = fit(shifted, frame_size(window), &work_areas(window));
        // 先移過去再設大小：兩個螢幕的縮放比例不同時，移動會改變大小
        let _ = window.set_position(PhysicalPosition::new(b.x, b.y));
        let _ = window.set_size(PhysicalSize::new(b.width, b.height));
        states.known.lock().unwrap().insert(window.label().to_string(), b);
        if b.maximized {
            let _ = window.maximize();
        }
    } else if let Some(b) = current(window, None) {
        states.known.lock().unwrap().insert(window.label().to_string(), b);
    }
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    let Some(states) = window.try_state::<WindowStates>() else { return };
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::Focused(true) => {
            let _ = states.changed.send(window.label().to_string());
        }
        WindowEvent::CloseRequested { .. } => {
            if let Some(w) = window.app_handle().get_webview_window(window.label()) {
                remember(&w, true);
            }
        }
        WindowEvent::Destroyed => {
            states.known.lock().unwrap().remove(window.label());
        }
        _ => {}
    }
}

// 記下視窗現在的狀態；write = 也寫進檔案。縮到最小時沿用之前的；還沒還原好的視窗不記（不然預設大小會蓋掉上次的）
//   讀視窗狀態要等主執行緒，所以讀的時候不能鎖著 known
fn remember(window: &WebviewWindow, write: bool) {
    let states = window.state::<WindowStates>();
    let Some(before) = states.known.lock().unwrap().get(window.label()).copied() else { return };
    let Some(now) = current(window, Some(before)) else { return };
    let mut known = states.known.lock().unwrap();
    known.insert(window.label().to_string(), now);
    if write {
        save(window.app_handle(), &now);
    }
}

fn current(window: &WebviewWindow, before: Option<Bounds>) -> Option<Bounds> {
    if window.is_minimized().ok()? {
        return before;
    }
    let maximized = window.is_maximized().ok()?;
    if let (true, Some(b)) = (maximized, before) {
        return Some(Bounds { maximized, ..b }); // 最大化時保留原本的大小，取消最大化才回得去
    }
    let (pos, size) = (window.outer_position().ok()?, window.inner_size().ok()?);
    if size.width == 0 || size.height == 0 {
        return before;
    }
    Some(Bounds { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized })
}

fn load(app: &AppHandle) -> Option<Bounds> {
    let text = fs::read_to_string(app.path().app_data_dir().ok()?.join(FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

// 先寫到暫存檔再換上去：寫到一半被中斷也不會弄壞原本的
fn save(app: &AppHandle, b: &Bounds) {
    let (Ok(dir), Ok(text)) = (app.path().app_data_dir(), serde_json::to_string(b)) else { return };
    let tmp = dir.join(format!("{FILE}.tmp"));
    let _ = fs::create_dir_all(&dir);
    if fs::write(&tmp, text).is_ok() {
        let _ = fs::rename(&tmp, dir.join(FILE));
    }
}

// 外框（標題列、選單、邊框）比內容多出來的大小
fn frame_size(window: &WebviewWindow) -> (i32, i32) {
    match (window.outer_size(), window.inner_size()) {
        (Ok(o), Ok(i)) => (o.width as i32 - i.width as i32, o.height as i32 - i.height as i32),
        _ => (0, 0),
    }
}

// 每個螢幕扣掉工作列的範圍，主螢幕排第一個
fn work_areas(window: &WebviewWindow) -> Vec<Area> {
    let primary = window.primary_monitor().ok().flatten();
    let others = window.available_monitors().unwrap_or_default();
    primary
        .iter()
        .chain(&others)
        .map(|m| {
            let r = m.work_area();
            Area { x: r.position.x, y: r.position.y, width: r.size.width as i32, height: r.size.height as i32 }
        })
        .collect()
}

// 標題列抓得到、大小放得下就不動；螢幕拔掉了就移到主螢幕中間，太大就縮小
fn fit(b: Bounds, frame: (i32, i32), areas: &[Area]) -> Bounds {
    let Some(&primary) = areas.first() else { return b };
    let w = b.width as i32 + frame.0;
    let overlap = |a: &Area| (b.x + w).min(a.x + a.width) - b.x.max(a.x);
    let reachable = |a: &&Area| overlap(a) >= MIN_GRAB && b.y + TITLE_HEIGHT > a.y && b.y + TITLE_HEIGHT <= a.y + a.height;
    let found = areas.iter().filter(reachable).max_by_key(|a| overlap(a)).copied();
    let a = found.unwrap_or(primary);
    // 外框的左右和下面有看不見的邊，貼齊螢幕時會超出一點，所以用內容的寬度來比
    let (width, height) = ((b.width as i32).min(a.width), (b.height as i32).min(a.height - frame.1));
    let shrunk = width < b.width as i32 || height < b.height as i32;
    let (x, y) =
        if found.is_none() || shrunk { (a.x + (a.width - width - frame.0) / 2, a.y + (a.height - height - frame.1).max(0) / 2) } else { (b.x, b.y) };
    Bounds { x, y, width: width.max(1) as u32, height: height.max(1) as u32, maximized: b.maximized }
}

#[cfg(test)]
mod tests {
    use super::*;
    const MAIN: Area = Area { x: 0, y: 0, width: 2560, height: 1380 };
    const LEFT: Area = Area { x: -1920, y: 139, width: 1920, height: 1020 };
    const FRAME: (i32, i32) = (18, 70);
    fn at(x: i32, y: i32, width: u32, height: u32) -> Bounds {
        Bounds { x, y, width, height, maximized: false }
    }
    #[test]
    fn keeps_a_window_that_fits() {
        for b in [at(100, 100, 1400, 900), at(-1800, 200, 1200, 700), at(-9, 0, 1280, 1310), at(2300, 900, 1400, 900)] {
            assert_eq!(fit(b, FRAME, &[MAIN, LEFT]), b);
        }
    }
    #[test]
    fn moves_back_when_the_monitor_is_gone() {
        let b = fit(Bounds { maximized: true, ..at(-1800, 200, 1200, 700) }, FRAME, &[MAIN]);
        assert_eq!(b, Bounds { x: 671, y: 305, width: 1200, height: 700, maximized: true });
        assert_eq!(fit(at(-32000, -32000, 1200, 700), FRAME, &[MAIN, LEFT]).x, 671);
    }
    #[test]
    fn shrinks_a_window_that_is_too_big() {
        let b = fit(at(0, 0, 3000, 2000), FRAME, &[MAIN]);
        assert_eq!((b.y, b.width, b.height), (0, 2560, 1310));
    }
}
