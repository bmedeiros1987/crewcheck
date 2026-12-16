package com.crewcheck.agora;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.widget.*;

public final class ConfigActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        var manager = AppWidgetManager.getInstance(this);
        if (!AgoraWidget.owns(this, manager, id)) { finish(); return; }
        var prefs = AgoraWidget.prefs(this, id);
        var scroll = new ScrollView(this);
        var panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int inset = (int)(24 * getResources().getDisplayMetrics().density);
        panel.setPadding(inset, inset * 2, inset, inset);
        scroll.addView(panel);
        setContentView(scroll);
        var title = new TextView(this);
        title.setText("CrewCheck Agora · homologação\nEscolher o que exibir neste widget");
        title.setTextSize(22);
        panel.addView(title);
        var info = new TextView(this);
        info.setText("Somente dados fictícios. Não usa sua escala, conta, GPS ou previsão ao vivo.");
        panel.addView(info);
        var stage = new Spinner(this);
        var adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item,
            new String[]{"Antes da apresentação", "Em jornada", "Pernoite", "Folga"});
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        stage.setAdapter(adapter);
        stage.setSelection(prefs.getInt("stage", 0));
        panel.addView(stage);
        var schedule = check(panel, "Escala e apresentação", prefs.getBoolean("schedule", true));
        var mobility = check(panel, "Deslocamento (simulado)", prefs.getBoolean("mobility", true));
        var overnight = check(panel, "Pernoite", prefs.getBoolean("overnight", true));
        var gate = check(panel, "Portão e terminal (só na prévia)", prefs.getBoolean("gate", true));
        var weather = check(panel, "Meteorologia (opcional)", prefs.getBoolean("weather", false));
        var pickup = check(panel, "Traslado confirmado no exemplo de pernoite", prefs.getBoolean("pickup", true));
        var progressLabel = new TextView(this);
        progressLabel.setText("Posição simulada no trajeto");
        panel.addView(progressLabel);
        var progress = new SeekBar(this);
        progress.setMax(100);
        progress.setProgress(prefs.getInt("progress", 0));
        panel.addView(progress);
        var save = new Button(this);
        save.setText("Salvar neste widget");
        panel.addView(save);
        save.setOnClickListener(v -> {
            if (!AgoraWidget.owns(this, manager, id)) { finish(); return; }
            prefs.edit().putInt("stage", stage.getSelectedItemPosition()).putBoolean("schedule", schedule.isChecked())
                .putBoolean("mobility", mobility.isChecked()).putBoolean("overnight", overnight.isChecked())
                .putBoolean("gate", gate.isChecked()).putBoolean("weather", weather.isChecked()).putBoolean("pickup", pickup.isChecked())
                .putInt("progress", progress.getProgress()).putLong("start", System.currentTimeMillis()).apply();
            AgoraWidget.render(this, manager, id);
            setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
            finish();
        });
    }

    private CheckBox check(LinearLayout panel, String label, boolean value) {
        var box = new CheckBox(this);
        box.setText(label); box.setChecked(value); panel.addView(box); return box;
    }
}
