"""USB serial link to the RoArm-M3 (115200 baud, newline-terminated JSON).

The reviewed firmware streams a T:1051 feedback line on every loop when its
InfoPrint setting is 2 (the source default) and also answers explicit T:105
requests. A background thread reads every line; any valid T:1051 line updates
telemetry with the time it was received.

Like Waveshare's own SDK, DTR/RTS are held low so that opening the port does
not reset the ESP32 (a reset re-runs the firmware boot sequence, which MOVES
the arm to its initial pose).
"""

from __future__ import annotations

import threading
import time

from .base import Transport, TransportError

try:  # pyserial is optional so simulation works without it
    import serial
    import serial.tools.list_ports
except ImportError:  # pragma: no cover
    serial = None


PORT_HINTS = ("usbserial", "wchusbserial", "cp210", "ch34", "ch910", "usb serial", "uart",
              "usbmodem", "silicon labs")


def list_serial_ports() -> list[dict]:
    if serial is None:
        return []
    ports = []
    for p in serial.tools.list_ports.comports():
        text = f"{p.device} {p.description}".lower()
        ports.append({"device": p.device, "description": p.description or "",
                      "likely_arm": any(h in text for h in PORT_HINTS)})
    return ports


class SerialTransport(Transport):
    kind = "serial"
    physical = True

    def __init__(self, port: str, baud_rate: int = 115200, write_timeout: float = 0.5):
        super().__init__()
        if not port:
            raise TransportError("No serial port selected")
        self.port = port
        self.baud_rate = baud_rate
        self.write_timeout = write_timeout
        self._ser = None
        self._write_lock = threading.Lock()
        self._reader: threading.Thread | None = None
        self._running = False

    def open(self) -> None:
        if serial is None:
            raise TransportError("pyserial is not installed")
        try:
            ser = serial.Serial()
            ser.port = self.port
            ser.baudrate = self.baud_rate
            ser.timeout = 0.1
            ser.write_timeout = self.write_timeout
            ser.rts = False
            ser.dtr = False
            ser.open()
            ser.reset_input_buffer()
        except Exception as exc:  # serial.SerialException, OSError, ValueError
            raise TransportError(f"Could not open {self.port}: {exc}") from exc
        self._ser = ser
        self._running = True
        self._reader = threading.Thread(target=self._read_loop, name="serial-reader", daemon=True)
        self._reader.start()

    def close(self) -> None:
        self._running = False
        ser, self._ser = self._ser, None
        if ser is not None:
            try:
                ser.close()
            except Exception:
                pass
        if self._reader and self._reader is not threading.current_thread():
            self._reader.join(timeout=1.0)

    def _transmit(self, encoded: str) -> str | None:
        ser = self._ser
        if ser is None:
            raise TransportError("Serial port is not open")
        try:
            with self._write_lock:
                # write_timeout bounds this call. No flush(): tcdrain() has no
                # timeout and would hang forever (holding the lock) if a USB
                # adapter stalled.
                ser.write((encoded + "\n").encode("utf-8"))
        except Exception as exc:
            raise TransportError(f"Serial write failed: {exc}") from exc
        return None

    def _read_loop(self) -> None:
        buf = bytearray()
        while self._running:
            ser = self._ser
            if ser is None:
                break
            try:
                chunk = ser.read(max(1, min(4096, ser.in_waiting or 1)))
            except Exception as exc:
                if self._running:
                    self._running = False
                    self._emit_error(TransportError(f"Serial read failed: {exc}"))
                break
            if not chunk:
                continue
            buf.extend(chunk)
            if len(buf) > 65536:          # never let garbage grow without bound
                buf = buf[-4096:]
            while b"\n" in buf:
                line, _, rest = buf.partition(b"\n")
                buf = bytearray(rest)
                self._emit_line(line.decode("utf-8", errors="replace"), time.monotonic())

    def describe(self) -> dict:
        d = super().describe()
        d.update(port=self.port, baud_rate=self.baud_rate)
        return d
