<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A gate becomes a campus entrance of its own: a name people search for and see on the map, weekly
 * hours (a closed gate is not routed through), who it is for, and an optional guard house beside it.
 * All empty for the other kinds of object.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            $table->string('name', 80)->nullable()->after('kind');
            // Same weekly format as a building's (App\Services\OpeningHours); null = always open.
            $table->json('opening_hours')->nullable()->after('parking_cars');
            // everyone, vehicles or staff (CampusObject::GATE_ACCESS); null = everyone.
            $table->string('access', 16)->nullable()->after('opening_hours');
            $table->boolean('guardhouse')->default(false)->after('access');
        });
    }

    public function down(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            $table->dropColumn(['name', 'opening_hours', 'access', 'guardhouse']);
        });
    }
};
