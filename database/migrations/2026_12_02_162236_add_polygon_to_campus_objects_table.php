<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A pond's outline ([{lat, lng}], drawn point by point like a building). Only ponds have one: every
 * other campus object is a point with a size.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            $table->json('polygon')->nullable()->after('length_m');
        });
    }

    public function down(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            $table->dropColumn('polygon');
        });
    }
};
