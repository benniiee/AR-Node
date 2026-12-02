<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * How a gate looks: plain (stone pillars, steel gate), framed (a beam across the top, red diagonal-bar
 * gate with a pedestrian side gate) or arch (tall posts holding a signboard). The arch's sign text is
 * its own field, so the board can read "WESTERN MINDANAO STATE UNIVERSITY" while the gate is "Main Gate".
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            // CampusObject::GATE_STYLES; null = plain.
            $table->string('style', 16)->nullable()->after('guardhouse');
            $table->string('sign_text', 60)->nullable()->after('style');
        });
    }

    public function down(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            $table->dropColumn(['style', 'sign_text']);
        });
    }
};
