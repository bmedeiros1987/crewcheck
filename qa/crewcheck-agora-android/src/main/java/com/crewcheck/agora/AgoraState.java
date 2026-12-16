package com.crewcheck.agora;

final class AgoraState {
    enum Stage { BASE, DUTY, HOTEL, REST }
    record Pickup(String account, String stay, long at, boolean confirmed) {}
    record Model(String title, String next, long until, int progress, String weather) {}

    static Model project(Stage stage, boolean schedule, boolean mobility, boolean overnight,
                         boolean weather, String account, String stay, Pickup pickup,
                         long airportApz, long now, int progress) {
        String condition = weather ? switch (stage) {
            case BASE -> "☀ Brasília · 24 °C";
            case DUTY -> "☁ Destino · 22 °C";
            case HOTEL -> "☂ Pernoite · 23 °C";
            case REST -> "☾ Céu limpo · 20 °C";
        } : "";
        return switch (stage) {
            case BASE -> new Model("Apresentação", schedule ? "BSB · hora do aparelho" : "",
                    schedule && airportApz > now ? airportApz : 0, mobility ? clamp(progress) : -1, condition);
            case DUTY -> new Model("Em jornada", schedule ? "BSB → JPA" : "", 0, -1, condition);
            case HOTEL -> {
                boolean validPickup = mobility && pickup != null && pickup.confirmed
                    && account != null && !account.isBlank() && account.equals(pickup.account)
                    && stay != null && !stay.isBlank() && stay.equals(pickup.stay) && pickup.at > now
                    && (airportApz <= 0 || pickup.at < airportApz);
                String label = overnight ? "Pernoite · João Pessoa" : "";
                if (mobility) label += (label.isEmpty() ? "" : " · ") + (validPickup ? "Traslado confirmado" : "Traslado a confirmar");
                yield new Model("Descanso", label, validPickup ? pickup.at : 0,
                        validPickup ? clamp(progress) : -1, condition);
            }
            case REST -> new Model("Folga", schedule ? "Sem programação no exemplo" : "", 0, -1, condition);
        };
    }

    // The launcher shows a clock time, not a timer that can become negative.
    static long displayTime(Stage stage, boolean schedule, long airportApz, Model model) {
        if (stage == Stage.BASE && schedule) return Math.max(0, airportApz);
        return stage == Stage.HOTEL ? model.until() : 0L;
    }

    private static int clamp(int p) { return Math.min(100, Math.max(0, p)); }
    private AgoraState() {}
}
